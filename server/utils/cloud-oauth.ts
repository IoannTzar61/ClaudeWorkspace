import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createError } from 'h3'
import { addRemote, cloudRoot, cloudStatus, rcloneBinary } from './cloud'
import { browserCloseTab, browserOpen, browserTabs, cdpAvailable } from './browser-cdp'

/**
 * v0.9.4 (2.9): вход в Google Drive / Яндекс.Диск через встроенный браузер сервера.
 *
 * 1. Панель запускает «rclone authorize <backend> --auth-no-open-browser» — он слушает 127.0.0.1:53682 на сервере.
 * 2. Панель сама проходит его ссылку /auth?state=… (редирект 307) и открывает страницу провайдера во встроенном браузере.
 *    Разрешены только хосты из providerHosts.
 * 3. После входа провайдер отправляет вкладку на http://127.0.0.1:53682/?state=…&code=…. Из контейнера браузера
 *    этот адрес недоступен (своя сеть), но панель видит его в списке вкладок через CDP.
 * 4. Панель сверяет state и передаёт в rclone на сервере только query этого адреса. rclone меняет код на токен,
 *    печатает его в stdout, панель создаёт диск через addRemote. Токен в браузер пользователя не уходит.
 * Исключение для 127.0.0.1:53682 в сетевых правилах браузера не нужно.
 */
const callbackOrigin = 'http://127.0.0.1:53682'
const jobTimeoutMs = 10 * 60_000
const providers = {
  'google-drive': { backend: 'drive', hosts: ['accounts.google.com'] },
  'yandex-oauth': { backend: 'yandex', hosts: ['oauth.yandex.com', 'oauth.yandex.ru'] },
} as const
export type OAuthKind = keyof typeof providers
export type OAuthStatus = 'starting' | 'waiting' | 'exchanging' | 'done' | 'error' | 'cancelled'
export type OAuthPublic = { id: string; kind: OAuthKind; name: string; status: OAuthStatus; message: string; startedAt: number }

type Job = OAuthPublic & {
  child: ChildProcess | null
  state: string
  tabId: string | null
  stdout: string
  stderr: string
  poll: NodeJS.Timeout | null
  timer: NodeJS.Timeout | null
  home: string
}

let job: Job | null = null

function publicJob(value: Job | null): OAuthPublic | null {
  if (!value) return null
  const { id, kind, name, status, message, startedAt } = value
  return { id, kind, name, status, message, startedAt }
}

export function oauthStatus(): OAuthPublic | null {
  return publicJob(job)
}

function active(value: Job | null): value is Job {
  return !!value && ['starting', 'waiting', 'exchanging'].includes(value.status)
}

async function finish(current: Job, status: OAuthStatus, message: string) {
  if (!active(current)) return
  current.status = status
  current.message = message
  if (current.poll) clearInterval(current.poll)
  if (current.timer) clearTimeout(current.timer)
  current.poll = current.timer = null
  if (current.child && current.child.exitCode === null) current.child.kill('SIGTERM')
  current.child = null
  if (current.tabId) await browserCloseTab(current.tabId).catch(() => undefined)
  await rm(current.home, { recursive: true, force: true }).catch(() => undefined)
}

function waitForAuthUrl(current: Job, timeout = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const check = setInterval(() => {
      const match = /http:\/\/127\.0\.0\.1:53682\/auth\?state=([A-Za-z0-9_-]+)/.exec(current.stderr + current.stdout)
      if (match) { clearInterval(check); current.state = match[1]!; resolve(match[0]); return }
      if (!current.child || current.child.exitCode !== null || Date.now() - started > timeout) {
        clearInterval(check)
        const busy = /address already in use/i.test(current.stderr)
        reject(new Error(busy ? 'порт 53682 занят: на сервере уже идёт другой вход rclone.' : 'rclone не выдал ссылку для входа.'))
      }
    }, 200)
  })
}

function extractToken(stdout: string): string | null {
  const block = /--->\s*([\s\S]*?)\s*<---/.exec(stdout)?.[1] ?? /\{[^\n]*"access_token"[^\n]*\}/.exec(stdout)?.[0] ?? ''
  try {
    const parsed = JSON.parse(block.trim()) as { access_token?: unknown }
    return typeof parsed.access_token === 'string' ? block.trim() : null
  } catch { return null }
}

/** Принять адрес возврата (из вкладки или вставленный вручную) и передать его rclone. */
async function deliver(current: Job, address: string) {
  let url: URL
  try { url = new URL(address) } catch { throw createError({ statusCode: 400, message: 'Это не адрес.' }) }
  if (url.origin !== callbackOrigin || url.pathname !== '/') throw createError({ statusCode: 400, message: 'Адрес должен начинаться с ' + callbackOrigin + '/?' })
  if (url.searchParams.get('state') !== current.state) throw createError({ statusCode: 400, message: 'Адрес от другого входа (state не совпадает).' })
  if (!url.searchParams.get('code')) {
    const reason = url.searchParams.get('error_description') || url.searchParams.get('error') || 'вход отменён'
    await finish(current, 'error', 'Провайдер не выдал доступ: ' + reason.slice(0, 200))
    return
  }
  current.status = 'exchanging'
  current.message = 'Получаю токен…'
  if (current.poll) clearInterval(current.poll)
  current.poll = null
  // Только query из проверенного адреса; хост и путь фиксированы — подменить адрес запроса нельзя.
  const response = await fetch(callbackOrigin + '/' + url.search, { redirect: 'manual', signal: AbortSignal.timeout(30_000) }).catch(() => null)
  if (!response || response.status >= 400) {
    await finish(current, 'error', 'rclone не принял код входа. Попробуйте ещё раз.')
    return
  }
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && current.child && current.child.exitCode === null && !extractToken(current.stdout)) {
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  const token = extractToken(current.stdout)
  if (!token) {
    const detail = current.stderr.split('\n')
      .filter(line => /error|fail/i.test(line))
      .map(line => line.replace(/^.*?(NOTICE|ERROR|CRITICAL)\s*:\s*/, '').replace(/^(Fatal error:\s*)+/i, ''))
      .pop() || ''
    await finish(current, 'error', 'Токен не получен' + (detail ? ': ' + detail.slice(0, 200) : '.'))
    return
  }
  try {
    await addRemote({ name: current.name, kind: current.kind, token })
    await finish(current, 'done', `Диск «${current.name}» подключён.`)
  } catch (error) {
    await finish(current, 'error', String((error as { message?: string }).message || error).slice(0, 300))
  }
}

async function pollTabs(current: Job) {
  if (current.status !== 'waiting') return
  const tabs = await browserTabs().catch(() => [])
  const hit = tabs.find(tab => tab.url.startsWith(callbackOrigin + '/?'))
  if (hit) {
    current.tabId = hit.id
    await deliver(current, hit.url).catch(error => finish(current, 'error', String((error as { message?: string }).message || error)))
  }
}

export async function startOAuth(input: unknown): Promise<OAuthPublic> {
  const record = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const kind = record.kind as OAuthKind
  const provider = providers[kind]
  if (!provider) throw createError({ statusCode: 400, message: 'Вход через браузер есть только для Google Drive и Яндекс.Диска (OAuth).' })
  const name = typeof record.name === 'string' ? record.name.trim() : ''
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(name)) throw createError({ statusCode: 400, message: 'Имя диска: латиница, цифры, «-» и «_», до 32 символов.' })
  if (active(job)) throw createError({ statusCode: 409, message: 'Уже идёт вход в облако. Завершите или отмените его.' })
  const status = await cloudStatus()
  if (!status.installed) throw createError({ statusCode: 503, message: 'rclone не установлен на сервере.' })
  if (status.remotes.some(remote => remote.name === name)) throw createError({ statusCode: 409, message: 'Диск с таким именем уже есть.' })
  if (!(await cdpAvailable())) throw createError({ statusCode: 503, message: 'Встроенный браузер не запущен. Откройте 🌐 и дождитесь запуска.' })
  const bin = (await rcloneBinary())!

  const home = join(cloudRoot, 'oauth-' + randomBytes(6).toString('hex'))
  await mkdir(home, { recursive: true, mode: 0o700 })
  const current: Job = {
    id: randomBytes(8).toString('hex'), kind, name, status: 'starting', message: 'Запускаю rclone…', startedAt: Date.now(),
    child: null, state: '', tabId: null, stdout: '', stderr: '', poll: null, timer: null, home,
  }
  job = current
  // Отдельный пустой конфиг: authorize ничего не пишет в рабочий rclone.conf.
  const child = spawn(bin, ['--config', join(home, 'rclone.conf'), 'authorize', provider.backend, '--auth-no-open-browser'], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  current.child = child
  const cap = (text: string, chunk: Buffer) => (text + chunk.toString('utf8')).slice(-64 * 1024)
  child.stdout!.on('data', (chunk: Buffer) => { current.stdout = cap(current.stdout, chunk) })
  child.stderr!.on('data', (chunk: Buffer) => { current.stderr = cap(current.stderr, chunk) })
  child.on('error', () => { void finish(current, 'error', 'Не удалось запустить rclone.') })
  child.on('exit', () => {
    if (current.status === 'waiting') void finish(current, 'error', 'rclone завершился раньше времени.')
  })
  current.timer = setTimeout(() => { void finish(current, 'error', 'Время на вход вышло (10 минут).') }, jobTimeoutMs)

  try {
    const authUrl = await waitForAuthUrl(current)
    const redirect = await fetch(authUrl, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
    const location = redirect.headers.get('location') || ''
    const target = new URL(location)
    if (target.protocol !== 'https:' || !(provider.hosts as readonly string[]).includes(target.hostname)) {
      throw new Error('rclone отправил на неожиданный адрес: ' + target.hostname)
    }
    await browserOpen(target.toString(), true).catch(() => undefined)
    const tabs = await browserTabs().catch(() => [])
    current.tabId = tabs.find(tab => provider.hosts.some(host => tab.url.includes(host)))?.id ?? null
    current.status = 'waiting'
    current.message = 'Войдите в аккаунт во встроенном браузере и разрешите доступ.'
    current.poll = setInterval(() => { void pollTabs(current) }, 1_000)
  } catch (error) {
    await finish(current, 'error', String((error as { message?: string }).message || error).slice(0, 300))
  }
  return publicJob(current)!
}

/** Запасной путь: пользователь вставляет адрес из строки встроенного браузера. */
export async function completeOAuth(input: unknown): Promise<OAuthPublic | null> {
  const record = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const current = job
  if (!current || current.status !== 'waiting' || record.id !== current.id) throw createError({ statusCode: 409, message: 'Нет активного входа.' })
  const address = typeof record.url === 'string' ? record.url.trim().slice(0, 4096) : ''
  await deliver(current, address)
  return publicJob(current)
}

export async function cancelOAuth(id: unknown): Promise<OAuthPublic | null> {
  if (job && job.id === id) await finish(job, 'cancelled', 'Вход отменён.')
  return publicJob(job)
}
