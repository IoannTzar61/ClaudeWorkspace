import { connect, type Socket } from 'node:net'
import { request } from 'node:http'
import { randomBytes } from 'node:crypto'

/**
 * Управление браузером сервера для Claude (v0.9.4, инструмент «Browser»).
 * Порт отладки Chromium (CDP) не публикуется: внутри контейнера мост cw-cdp-bridge отдаёт его в unix-сокет,
 * папка сокета на сервере — 0700 root, поэтому подключиться может только панель.
 * Файл без зависимостей: HTTP и WebSocket поверх unix-сокета реализованы здесь же.
 */
const stateRoot = process.env.STATE_DIRECTORY?.split(':')[0] || '/var/lib/claude-workspace'
export const cdpSocketPath = process.env.CW_CDP_SOCKET || stateRoot + '/browser/cdp/cdp.sock'

const maxMessage = 64 * 1024 * 1024

type Json = Record<string, unknown>
export type BrowserTab = { id: string; title: string; url: string }

function httpJson(path: string, method = 'GET', timeout = 8_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: cdpSocketPath, path, method, headers: { Host: 'localhost' }, timeout }, (res) => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > 4 * 1024 * 1024) { req.destroy(new Error('ответ CDP слишком большой')); return }
        chunks.push(chunk)
      })
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        if ((res.statusCode || 500) >= 400) { reject(new Error(`CDP ${res.statusCode}: ${text.slice(0, 200)}`)); return }
        try { resolve(JSON.parse(text)) } catch { reject(new Error('CDP вернул не JSON')) }
      })
    })
    req.on('timeout', () => req.destroy(new Error('CDP не ответил вовремя')))
    req.on('error', (error: NodeJS.ErrnoException) => {
      reject(error.code === 'ENOENT' || error.code === 'ECONNREFUSED'
        ? new Error('браузер не запущен или мост CDP недоступен')
        : error)
    })
    req.end()
  })
}

/** Минимальный клиент WebSocket (RFC 6455) поверх unix-сокета: только текстовые сообщения, как в CDP. */
class CdpConnection {
  private socket!: Socket
  private buffer: Buffer = Buffer.alloc(0)
  private fragments: Buffer[] = []
  private nextId = 1
  private pending = new Map<number, { resolve: (value: Json) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()
  private listeners = new Set<(method: string, params: Json) => void>()
  private closed = false

  static open(wsPath: string, timeout = 8_000): Promise<CdpConnection> {
    const connection = new CdpConnection()
    return new Promise((resolve, reject) => {
      const socket = connect(cdpSocketPath)
      connection.socket = socket
      const timer = setTimeout(() => { socket.destroy(); reject(new Error('CDP: нет ответа на подключение')) }, timeout)
      const key = randomBytes(16).toString('base64')
      let head = Buffer.alloc(0)
      const onHandshake = (chunk: Buffer) => {
        head = Buffer.concat([head, chunk])
        const end = head.indexOf('\r\n\r\n')
        if (end < 0) { if (head.length > 16_384) socket.destroy(); return }
        socket.off('data', onHandshake)
        clearTimeout(timer)
        const status = head.subarray(0, end).toString('latin1').split('\r\n')[0] || ''
        if (!/^HTTP\/1\.1 101/.test(status)) { socket.destroy(); reject(new Error('CDP отказал: ' + status.slice(0, 100))); return }
        socket.on('data', data => connection.receive(data))
        const rest = head.subarray(end + 4)
        if (rest.length) connection.receive(rest)
        resolve(connection)
      }
      socket.on('data', onHandshake)
      socket.on('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timer)
        connection.fail(error)
        reject(error.code === 'ENOENT' || error.code === 'ECONNREFUSED'
          ? new Error('браузер не запущен или мост CDP недоступен') : error)
      })
      socket.on('close', () => connection.fail(new Error('соединение с браузером закрыто')))
      socket.on('connect', () => {
        socket.write(`GET ${wsPath} HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
          + `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`)
      })
    })
  }

  private fail(error: Error) {
    if (this.closed) return
    this.closed = true
    for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(error) }
    this.pending.clear()
  }

  private frame(opcode: number, payload: Buffer) {
    const mask = randomBytes(4)
    const length = payload.length
    const header = length < 126 ? Buffer.alloc(2) : length < 65_536 ? Buffer.alloc(4) : Buffer.alloc(10)
    header[0] = 0x80 | opcode
    if (length < 126) header[1] = 0x80 | length
    else if (length < 65_536) { header[1] = 0x80 | 126; header.writeUInt16BE(length, 2) } else { header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(length), 2) }
    const body = Buffer.alloc(length)
    for (let i = 0; i < length; i++) body[i] = payload[i]! ^ mask[i & 3]!
    this.socket.write(Buffer.concat([header, mask, body]))
  }

  private receive(data: Buffer) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data
    while (this.buffer.length >= 2) {
      const first = this.buffer[0]!
      const second = this.buffer[1]!
      let length = second & 0x7f
      let offset = 2
      if (length === 126) { if (this.buffer.length < 4) return; length = this.buffer.readUInt16BE(2); offset = 4 } else if (length === 127) {
        if (this.buffer.length < 10) return
        const big = this.buffer.readBigUInt64BE(2)
        if (big > BigInt(maxMessage)) { this.socket.destroy(); this.fail(new Error('сообщение CDP слишком большое')); return }
        length = Number(big); offset = 10
      }
      const masked = (second & 0x80) !== 0
      const maskOffset = offset
      if (masked) offset += 4
      if (this.buffer.length < offset + length) return
      let payload = this.buffer.subarray(offset, offset + length)
      if (masked) {
        const copy = Buffer.alloc(length)
        for (let i = 0; i < length; i++) copy[i] = payload[i]! ^ this.buffer[maskOffset + (i & 3)]!
        payload = copy
      }
      this.buffer = this.buffer.subarray(offset + length)
      const opcode = first & 0x0f
      const fin = (first & 0x80) !== 0
      if (opcode === 0x8) { this.socket.end(); this.fail(new Error('браузер закрыл соединение')); return }
      if (opcode === 0x9) { this.frame(0xA, payload); continue }
      if (opcode === 0xA) continue
      if (opcode === 0x1 || opcode === 0x0) {
        this.fragments.push(Buffer.from(payload))
        const total = this.fragments.reduce((sum, part) => sum + part.length, 0)
        if (total > maxMessage) { this.socket.destroy(); this.fail(new Error('сообщение CDP слишком большое')); return }
        if (!fin) continue
        const text = Buffer.concat(this.fragments).toString('utf8')
        this.fragments = []
        this.dispatch(text)
      }
    }
  }

  private dispatch(text: string) {
    let message: Json
    try { message = JSON.parse(text) as Json } catch { return }
    if (typeof message.id === 'number') {
      const entry = this.pending.get(message.id)
      if (!entry) return
      this.pending.delete(message.id)
      clearTimeout(entry.timer)
      const error = message.error as { message?: string } | undefined
      if (error) entry.reject(new Error(String(error.message || 'ошибка CDP').slice(0, 300)))
      else entry.resolve((message.result as Json) || {})
    } else if (typeof message.method === 'string') {
      for (const listener of this.listeners) listener(message.method, (message.params as Json) || {})
    }
  }

  send(method: string, params: Json = {}, timeout = 30_000): Promise<Json> {
    if (this.closed) return Promise.reject(new Error('соединение с браузером закрыто'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: браузер не ответил за ${Math.round(timeout / 1000)} с`)) }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      this.frame(0x1, Buffer.from(JSON.stringify({ id, method, params })))
    })
  }

  /** Ждёт событие (например Page.loadEventFired); по таймауту просто возвращает false. */
  waitFor(method: string, timeout: number): Promise<boolean> {
    return new Promise((resolve) => {
      const listener = (name: string) => { if (name === method) { cleanup(); resolve(true) } }
      const timer = setTimeout(() => { cleanup(); resolve(false) }, timeout)
      const cleanup = () => { clearTimeout(timer); this.listeners.delete(listener) }
      this.listeners.add(listener)
    })
  }

  close() {
    if (!this.closed) { this.closed = true; try { this.socket.end() } catch { /* уже закрыт */ } }
  }
}

// Вкладка, с которой Claude работал последней (живёт, пока работает панель).
let currentTab: string | null = null

export async function browserTabs(): Promise<BrowserTab[]> {
  const list = await httpJson('/json/list')
  if (!Array.isArray(list)) return []
  return list
    .filter((item: Json) => item.type === 'page' && typeof item.id === 'string' && !String(item.url || '').startsWith('devtools://'))
    .map((item: Json) => ({ id: String(item.id), title: String(item.title || '').slice(0, 200), url: String(item.url || '').slice(0, 500) }))
}

async function pickTab(tabId?: string): Promise<BrowserTab> {
  const tabs = await browserTabs()
  const wanted = tabId || currentTab
  const tab = tabs.find(item => item.id === wanted) || tabs[0]
  if (!tab) {
    const created = await httpJson('/json/new?about:blank', 'PUT') as Json
    if (typeof created.id !== 'string') throw new Error('не удалось открыть вкладку')
    currentTab = created.id
    return { id: created.id, title: '', url: 'about:blank' }
  }
  currentTab = tab.id
  return tab
}

async function withTab<T>(tabId: string | undefined, work: (cdp: CdpConnection, tab: BrowserTab) => Promise<T>): Promise<T> {
  const tab = await pickTab(tabId)
  if (!/^[A-Za-z0-9]{8,64}$/.test(tab.id)) throw new Error('неожиданный id вкладки')
  const cdp = await CdpConnection.open('/devtools/page/' + tab.id)
  try { return await work(cdp, tab) } finally { cdp.close() }
}

async function evaluate(cdp: CdpConnection, expression: string, awaitPromise = false, timeout = 20_000): Promise<unknown> {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, timeout }, timeout + 5_000)
  const details = result.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined
  if (details) throw new Error('ошибка на странице: ' + String(details.exception?.description || details.text || '').slice(0, 300))
  return (result.result as { value?: unknown } | undefined)?.value
}

async function pageInfo(cdp: CdpConnection) {
  const value = await evaluate(cdp, 'JSON.stringify({ title: document.title, url: location.href, ready: document.readyState })') as string
  try { return JSON.parse(value) as { title: string; url: string; ready: string } } catch { return { title: '', url: '', ready: '' } }
}

export async function browserOpen(url: string, newTab = false): Promise<string> {
  if (newTab) {
    // Chromium раскодирует запрос /json/new сам; encodeURIComponent сохраняет «#» и «&» в адресе.
    const created = await httpJson('/json/new?' + encodeURIComponent(url), 'PUT') as Json
    if (typeof created.id !== 'string') throw new Error('не удалось открыть вкладку')
    currentTab = created.id
  }
  return withTab(undefined, async (cdp) => {
    await cdp.send('Page.enable')
    await cdp.send('Page.bringToFront').catch(() => undefined)
    if (!newTab) {
      const loaded = cdp.waitFor('Page.loadEventFired', 30_000)
      const result = await cdp.send('Page.navigate', { url }, 35_000)
      if (typeof result.errorText === 'string' && result.errorText) throw new Error('страница не открылась: ' + result.errorText)
      await loaded
    } else {
      await cdp.waitFor('Page.loadEventFired', 20_000)
    }
    const info = await pageInfo(cdp)
    return `Открыто: ${info.url}\nЗаголовок: ${info.title}\nСостояние: ${info.ready}`
  })
}

export async function browserHtml(source: boolean, maxChars: number): Promise<string> {
  return withTab(undefined, async (cdp) => {
    const info = await pageInfo(cdp)
    // source: исходный HTML с сервера (как видит поисковый робот без JS), иначе — текущий DOM после скриптов.
    const html = String(await evaluate(cdp, source
      ? 'fetch(location.href, { credentials: "include", cache: "no-store" }).then(r => r.text())'
      : 'document.documentElement ? document.documentElement.outerHTML : ""', source, 30_000) ?? '')
    const cut = html.length > maxChars ? html.slice(0, maxChars) + `\n…[обрезано: всего ${html.length} символов]` : html
    return `${source ? 'Исходный HTML' : 'DOM после скриптов'}: ${info.url}\n\n${cut}`
  })
}

export async function browserText(maxChars: number): Promise<string> {
  return withTab(undefined, async (cdp) => {
    const info = await pageInfo(cdp)
    const text = String(await evaluate(cdp, 'document.body ? document.body.innerText : ""') ?? '')
    const cut = text.length > maxChars ? text.slice(0, maxChars) + `\n…[обрезано: всего ${text.length} символов]` : text
    return `${info.title}\n${info.url}\n\n${cut}`
  })
}

export async function browserScreenshot(fullPage: boolean): Promise<{ data: string; info: string }> {
  return withTab(undefined, async (cdp) => {
    const info = await pageInfo(cdp)
    const result = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: fullPage }, 45_000)
    const data = typeof result.data === 'string' ? result.data : ''
    if (!data) throw new Error('скриншот пустой')
    return { data, info: `${info.title} — ${info.url}` }
  })
}

// Список интерактивных элементов: помечаем их data-cw-ref, чтобы потом кликать по номеру, а не угадывать селектор.
const elementsScript = `(() => {
  const nodes = document.querySelectorAll('a[href], button, input, textarea, select, [role=button], [role=link], [contenteditable=true], summary, label');
  const out = []; let n = 0;
  for (const el of nodes) {
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    if (r.width < 2 || r.height < 2 || s.visibility === 'hidden' || s.display === 'none') continue;
    n++; el.setAttribute('data-cw-ref', String(n));
    const tag = el.tagName.toLowerCase(); const type = el.getAttribute('type');
    const label = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    const href = tag === 'a' ? (el.getAttribute('href') || '').slice(0, 120) : '';
    const inView = r.bottom > 0 && r.top < innerHeight;
    out.push(n + ': <' + tag + (type ? ' type=' + type : '') + '> ' + (label || '(без текста)') + (href ? ' → ' + href : '') + (inView ? '' : ' [вне экрана]'));
    if (n >= 300) break;
  }
  return out.join('\\n');
})()`

export async function browserElements(): Promise<string> {
  return withTab(undefined, async (cdp) => {
    const info = await pageInfo(cdp)
    const list = String(await evaluate(cdp, elementsScript) ?? '')
    return `${info.title} — ${info.url}\nЭлементы (ref: тип и текст):\n${list || '(не найдено)'}`
  })
}

function targetExpression(target: { ref?: number; selector?: string }) {
  if (target.ref !== undefined) return `document.querySelector(${JSON.stringify(`[data-cw-ref="${target.ref}"]`)})`
  if (target.selector) return `document.querySelector(${JSON.stringify(target.selector)})`
  throw new Error('укажи ref (из action: elements) или selector')
}

async function locate(cdp: CdpConnection, target: { ref?: number; selector?: string }) {
  const value = await evaluate(cdp, `(() => { const el = ${targetExpression(target)};
    if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName.toLowerCase(),
      password: el.type === 'password', text: (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 80) }); })()`)
  if (!value) throw new Error('элемент не найден: обнови список (action: elements)')
  return JSON.parse(String(value)) as { x: number; y: number; tag: string; password: boolean; text: string }
}

/** Цель клика/ввода — для текста подтверждения. Только читает страницу. */
export async function browserDescribe(target: { ref?: number; selector?: string }): Promise<{ label: string; password: boolean; url: string }> {
  return withTab(undefined, async (cdp) => {
    const info = await pageInfo(cdp)
    const value = await evaluate(cdp, `(() => { const el = ${targetExpression(target)}; if (!el) return null;
      return JSON.stringify({ tag: el.tagName.toLowerCase(), password: el.type === 'password',
        text: (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 80) }); })()`)
    if (!value) throw new Error('элемент не найден: обнови список (action: elements)')
    const el = JSON.parse(String(value)) as { tag: string; password: boolean; text: string }
    return { label: `<${el.tag}> ${el.text || '(без текста)'}`, password: el.password, url: info.url }
  })
}

async function settle(cdp: CdpConnection) {
  await new Promise(resolve => setTimeout(resolve, 700))
  const info = await pageInfo(cdp).catch(() => ({ title: '', url: '', ready: '' }))
  return `Страница: ${info.title} — ${info.url}`
}

export async function browserClick(target: { ref?: number; selector?: string }): Promise<string> {
  return withTab(undefined, async (cdp) => {
    const el = await locate(cdp, target)
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await cdp.send('Input.dispatchMouseEvent', { type, x: el.x, y: el.y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
    }
    return `Клик: <${el.tag}> ${el.text}\n` + await settle(cdp)
  })
}

const keys: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' }, Tab: { code: 'Tab', keyCode: 9 }, Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 }, Delete: { code: 'Delete', keyCode: 46 }, Space: { code: 'Space', keyCode: 32, text: ' ' },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 }, ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 }, ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  PageUp: { code: 'PageUp', keyCode: 33 }, PageDown: { code: 'PageDown', keyCode: 34 }, Home: { code: 'Home', keyCode: 36 }, End: { code: 'End', keyCode: 35 },
}
export const browserKeys = Object.keys(keys) as [string, ...string[]]

async function pressKey(cdp: CdpConnection, name: string) {
  const key = keys[name]
  if (!key) throw new Error('неизвестная клавиша ' + name)
  const base = { key: name === 'Space' ? ' ' : name, code: key.code, windowsVirtualKeyCode: key.keyCode, nativeVirtualKeyCode: key.keyCode }
  await cdp.send('Input.dispatchKeyEvent', { type: key.text ? 'keyDown' : 'rawKeyDown', ...base, ...(key.text ? { text: key.text } : {}) })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
}

export async function browserType(target: { ref?: number; selector?: string }, text: string, clear: boolean, submit: boolean): Promise<string> {
  return withTab(undefined, async (cdp) => {
    const el = await locate(cdp, target)
    await evaluate(cdp, `(() => { const el = ${targetExpression(target)}; el.focus();
      ${clear ? `if ('value' in el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); } else if (el.isContentEditable) el.textContent = '';` : ''} })()`)
    await cdp.send('Input.insertText', { text })
    if (submit) await pressKey(cdp, 'Enter')
    return `Введено ${text.length} симв. в <${el.tag}>${submit ? ' и нажат Enter' : ''}\n` + await settle(cdp)
  })
}

export async function browserPress(name: string): Promise<string> {
  return withTab(undefined, async (cdp) => { await pressKey(cdp, name); return `Нажата клавиша ${name}\n` + await settle(cdp) })
}

export async function browserScroll(pixels: number): Promise<string> {
  return withTab(undefined, async (cdp) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 400, y: 300, deltaX: 0, deltaY: pixels })
    await new Promise(resolve => setTimeout(resolve, 400))
    const pos = await evaluate(cdp, 'JSON.stringify([Math.round(scrollY), document.documentElement.scrollHeight, innerHeight])')
    const [y, height, view] = JSON.parse(String(pos)) as number[]
    return `Прокрутка: ${y} из ${Math.max(0, (height ?? 0) - (view ?? 0))} px`
  })
}

export async function browserBack(): Promise<string> {
  return withTab(undefined, async (cdp) => {
    await cdp.send('Page.enable')
    const loaded = cdp.waitFor('Page.loadEventFired', 15_000)
    await evaluate(cdp, 'history.back()')
    await loaded
    return await settle(cdp)
  })
}

export async function browserSwitch(tabId: string): Promise<string> {
  const tabs = await browserTabs()
  const tab = tabs.find(item => item.id === tabId)
  if (!tab) throw new Error('вкладка не найдена: action tabs покажет список')
  currentTab = tab.id
  await httpJson('/json/activate/' + tab.id).catch(() => undefined)
  return `Текущая вкладка: ${tab.title} — ${tab.url}`
}

export async function browserCloseTab(tabId: string): Promise<string> {
  if (!/^[A-Za-z0-9]{8,64}$/.test(tabId)) throw new Error('неверный id вкладки')
  await httpJson('/json/close/' + tabId).catch(() => undefined)
  if (currentTab === tabId) currentTab = null
  return 'Вкладка закрыта.'
}

export async function cdpAvailable(): Promise<boolean> {
  try { await httpJson('/json/version', 'GET', 3_000); return true } catch { return false }
}
