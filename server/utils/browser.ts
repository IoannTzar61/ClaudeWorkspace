import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { join } from 'node:path'
import { createError, setCookie, type H3Event } from 'h3'
import { expectedOrigin, requireUser, type SessionUser } from './auth'

/**
 * Браузер на сервере (v0.9.3): Chromium в контейнере Neko, исходящий трафик идёт с IP сервера.
 * Тяжёлую работу (Docker, образ, контейнер) делает скрипт /opt/claude-workspace/bin/cw-browser,
 * панель только вызывает его через execFile без оболочки и читает JSON-ответ.
 *
 * Безопасность:
 * - в браузере лежат сессии и логины, поэтому доступ только у главной учётки (как у облака);
 * - окно открывается по адресу /browser/ за тем же Nginx, который перед каждым запросом спрашивает
 *   панель (auth_request → /api/browser/auth), отдельного открытого порта у окна нет;
 * - контейнер в отдельной сети cw-browser-net (v0.9.4): к самому серверу открыты только 80/443,
 *   частные сети закрыты; порт отладки Chromium (CDP) остаётся внутри контейнера;
 * - пароль зрителя Neko случайный, лежит в файле root; панель входит в Neko сама и отдаёт браузеру
 *   только HttpOnly-cookie сессии, пароля в адресе нет (запасной путь — для старого контейнера).
 */
const installRoot = process.env.WORKSPACE_INSTALL_DIR || '/opt/claude-workspace'
const script = join(installRoot, 'bin', 'cw-browser')

export type BrowserState = 'unavailable' | 'not-installed' | 'stopped' | 'running' | 'error'
export type BrowserStatus = {
  state: BrowserState
  message: string
  startedAt: string | null
  /** Путь для iframe, без пароля. */
  path: string
}

export function requireBrowserUser(event: H3Event): SessionUser {
  const session = requireUser(event)
  if (!session.user.primary) {
    throw createError({ statusCode: 403, message: 'Браузер сервера доступен только главной учётной записи.' })
  }
  return session
}

function run(args: string[], timeout: number) {
  return new Promise<string>((resolve, reject) => {
    execFile(script, args, { timeout, maxBuffer: 64 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || stdout || error.message).toString().trim().split('\n').slice(-3).join(' ')))
      else resolve(stdout.toString())
    })
  })
}

async function toolPresent() {
  try {
    await access(script, constants.X_OK)
    return true
  } catch {
    return false
  }
}

const unavailable: BrowserStatus = {
  state: 'unavailable',
  message: 'Браузер сервера ещё не установлен. Обновите панель до версии 0.9.3 или новее.',
  startedAt: null,
  path: '/browser/',
}

function parse(text: string): BrowserStatus {
  try {
    const value = JSON.parse(text) as Record<string, unknown>
    const states: BrowserState[] = ['unavailable', 'not-installed', 'stopped', 'running', 'error']
    const state = states.includes(value.state as BrowserState) ? value.state as BrowserState : 'error'
    return {
      state,
      message: typeof value.message === 'string' ? value.message.slice(0, 300) : '',
      startedAt: typeof value.startedAt === 'string' ? value.startedAt : null,
      path: '/browser/',
    }
  } catch {
    return { ...unavailable, state: 'error', message: 'Не удалось прочитать состояние браузера.' }
  }
}

export async function browserStatus(): Promise<BrowserStatus> {
  if (!await toolPresent()) return unavailable
  try {
    return parse(await run(['status', '--json'], 15_000))
  } catch (error) {
    return { ...unavailable, state: 'error', message: (error as Error).message.slice(0, 300) }
  }
}

const nekoLocal = 'http://127.0.0.1:8080/browser'
const sessionCookie = 'NEKO_SESSION'

/**
 * Вход в Neko делает сама панель (v0.9.4): пароль зрителя не покидает сервер,
 * браузер пользователя получает только cookie сессии Neko (HttpOnly, Secure, путь /browser/).
 * Возвращает значение cookie или null, если вход не удался (старый контейнер без cookie и т. п.).
 */
async function nekoLogin(secret: string): Promise<string | null> {
  try {
    const response = await fetch(`${nekoLocal}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'viewer', password: secret }),
      signal: AbortSignal.timeout(8_000),
      redirect: 'manual',
    })
    if (!response.ok) return null
    const headers = response.headers as Headers & { getSetCookie?: () => string[] }
    const cookies = headers.getSetCookie ? headers.getSetCookie() : [headers.get('set-cookie') || '']
    for (const line of cookies) {
      const match = line.match(new RegExp(`^${sessionCookie}=([A-Za-z0-9_\\-]{16,256});`))
      if (match?.[1]) return match[1]
    }
    return null
  } catch {
    return null
  }
}

/** Запускает контейнер, если он остановлен, и возвращает путь для iframe. */
export async function openBrowser(event: H3Event): Promise<{ status: BrowserStatus; url: string | null }> {
  if (!await toolPresent()) throw createError({ statusCode: 503, message: unavailable.message })
  let status: BrowserStatus
  try {
    status = parse(await run(['start', '--json'], 90_000))
  } catch (error) {
    throw createError({ statusCode: 502, message: 'Не удалось запустить браузер: ' + (error as Error).message.slice(0, 300) })
  }
  if (status.state !== 'running') {
    throw createError({ statusCode: 502, message: status.message || 'Браузер не запустился.' })
  }
  let secret = ''
  try {
    secret = (await run(['viewer-password'], 10_000)).trim()
  } catch { /* без пароля окно покажет форму входа Neko */ }
  const valid = /^[A-Za-z0-9]{16,64}$/.test(secret)
  if (!valid) return { status, url: '/browser/' }
  // Secure-cookie браузер сохранит только по HTTPS; по HTTP (до настройки домена) остаётся прежний вход.
  const https = (expectedOrigin(event) || '').startsWith('https:')
  const token = https ? await nekoLogin(secret) : null
  if (token) {
    setCookie(event, sessionCookie, token, {
      httpOnly: true, secure: true, sameSite: 'strict', path: '/browser/', maxAge: 24 * 60 * 60,
    })
    return { status, url: '/browser/' }
  }
  // Запасной путь: контейнер старой версии без входа по cookie. Окно должно открыться в любом случае.
  return { status, url: `/browser/?usr=viewer&pwd=${secret}` }
}

/** Для инструмента «Browser»: запустить контейнер, если он остановлен (без cookie и iframe). */
export async function ensureBrowserRunning(): Promise<void> {
  if (!await toolPresent()) throw new Error(unavailable.message)
  const status = parse(await run(['start', '--json'], 240_000))
  if (status.state !== 'running') throw new Error(status.message || 'браузер не запустился')
}

/** Стартовые страницы (v0.9.4): хранит cw-browser, применяются при следующем запуске браузера. */
export async function browserStartPages(): Promise<string[]> {
  if (!await toolPresent()) return []
  try {
    const value = JSON.parse(await run(['start-pages', 'get'], 10_000)) as unknown
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 10) : []
  } catch {
    return []
  }
}

export async function setBrowserStartPages(urls: string[]): Promise<string[]> {
  if (!await toolPresent()) throw createError({ statusCode: 503, message: unavailable.message })
  const clean = urls.map(url => url.trim()).filter(Boolean)
  if (clean.length > 10) throw createError({ statusCode: 400, message: 'Не больше 10 стартовых страниц.' })
  for (const url of clean) {
    if (!/^https?:\/\/[^\s"\\]{1,500}$/.test(url)) throw createError({ statusCode: 400, message: 'Неверный адрес: ' + url.slice(0, 100) })
  }
  try {
    await run(['start-pages', 'set', ...clean], 10_000)
  } catch (error) {
    throw createError({ statusCode: 502, message: 'Не удалось сохранить: ' + (error as Error).message.slice(0, 300) })
  }
  return browserStartPages()
}

export type BrowserCheck = { id: string; ok: boolean; text: string }

/** Мини-диагностика для окна браузера (v0.9.4). Никогда не бросает: при сбое возвращает одну проверку с ошибкой. */
export async function browserDiag(): Promise<BrowserCheck[]> {
  if (!await toolPresent()) return [{ id: 'tool', ok: false, text: unavailable.message }]
  try {
    const value = JSON.parse(await run(['diag'], 20_000)) as unknown
    if (!Array.isArray(value)) throw new Error('неожиданный ответ')
    return value.slice(0, 20).map((item: Record<string, unknown>) => ({
      id: String(item.id ?? '').slice(0, 32),
      ok: item.ok === true,
      text: String(item.text ?? '').slice(0, 300),
    }))
  } catch (error) {
    return [{ id: 'diag', ok: false, text: 'Диагностика не выполнилась: ' + (error as Error).message.slice(0, 200) }]
  }
}

/** Очистить профиль браузера: все входы на сайты сбрасываются, прошлый профиль остаётся в profile.prev. */
export async function resetBrowserProfile(): Promise<BrowserStatus> {
  if (!await toolPresent()) throw createError({ statusCode: 503, message: unavailable.message })
  try {
    return parse(await run(['reset-profile', '--json'], 60_000))
  } catch (error) {
    throw createError({ statusCode: 502, message: 'Не удалось очистить профиль: ' + (error as Error).message.slice(0, 300) })
  }
}

export async function stopBrowser(): Promise<BrowserStatus> {
  if (!await toolPresent()) return unavailable
  try {
    return parse(await run(['stop', '--json'], 60_000))
  } catch (error) {
    throw createError({ statusCode: 502, message: 'Не удалось остановить браузер: ' + (error as Error).message.slice(0, 300) })
  }
}
