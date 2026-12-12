import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { join } from 'node:path'
import { createError, type H3Event } from 'h3'
import { requireUser, type SessionUser } from './auth'

/**
 * Браузер на сервере (v0.9.3): Chromium в контейнере Neko, исходящий трафик идёт с IP сервера.
 * Тяжёлую работу (Docker, образ, контейнер) делает скрипт /opt/claude-workspace/bin/cw-browser,
 * панель только вызывает его через execFile без оболочки и читает JSON-ответ.
 *
 * Безопасность:
 * - в браузере лежат сессии и логины, поэтому доступ только у главной учётки (как у облака);
 * - окно открывается по адресу /browser/ за тем же Nginx, который перед каждым запросом спрашивает
 *   панель (auth_request → /api/browser/auth), отдельного открытого порта у окна нет;
 * - порт отладки Chromium (CDP) слушает только 127.0.0.1 и наружу не выходит;
 * - пароль зрителя Neko случайный, лежит в файле root, наружу отдаётся только вошедшей главной учётке.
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

/** Запускает контейнер, если он остановлен, и возвращает путь для iframe с одноразовым входом. */
export async function openBrowser(): Promise<{ status: BrowserStatus; url: string | null }> {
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
  const url = valid ? `/browser/?usr=viewer&pwd=${secret}` : '/browser/'
  return { status, url }
}

export async function stopBrowser(): Promise<BrowserStatus> {
  if (!await toolPresent()) return unavailable
  try {
    return parse(await run(['stop', '--json'], 60_000))
  } catch (error) {
    throw createError({ statusCode: 502, message: 'Не удалось остановить браузер: ' + (error as Error).message.slice(0, 300) })
  }
}
