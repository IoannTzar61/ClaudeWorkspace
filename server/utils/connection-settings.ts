import { randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { isIP } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { createError } from 'h3'

type LiveMode = 'claude' | 'subscription'

/**
 * Совместимый сервис (0.9.4): свой адрес API вместо api.anthropic.com.
 * Сервис должен понимать формат Anthropic (/v1/messages, SSE, tool use) — как у Claude Code с ANTHROPIC_BASE_URL.
 */
export type ProviderAuth = 'bearer' | 'x-api-key'
export type ProviderSettings = {
  /** Адрес без /v1 на конце, например https://tokenlavka.com */
  baseUrl: string
  /** bearer → ANTHROPIC_AUTH_TOKEN (Authorization: Bearer), x-api-key → ANTHROPIC_API_KEY. */
  auth: ProviderAuth
  /** Основная модель (ANTHROPIC_MODEL). Пусто — модель по умолчанию Claude Code. */
  model?: string
  opusModel?: string
  sonnetModel?: string
  haikuModel?: string
  subagentModel?: string
  /** Совместимый режим: без экспериментальных beta-заголовков. */
  compat?: boolean
}

type SavedSettings = { mode: LiveMode; apiKey?: string; provider?: ProviderSettings }
type ConnectionSettings = { mode: LiveMode | 'demo'; apiKey?: string; provider?: ProviderSettings }

// Ключи посредников бывают с точками и другими символами: любые видимые ASCII без пробелов.
const apiKeyPattern = /^[\x21-\x7e]{16,512}$/
export const providerModelIdPattern = /^[A-Za-z0-9][\w.:/@+-]{0,119}$/
const maxSettingsBytes = 8192
const providerModelKeys = ['model', 'opusModel', 'sonnetModel', 'haikuModel', 'subagentModel'] as const

function settingsPath() {
  const database = resolve(process.env.WORKSPACE_DB_PATH || '.workspace-data/workspace.sqlite')
  return join(dirname(database), 'assistant-settings.json')
}

function settingsUnavailable() {
  return createError({ statusCode: 503, statusMessage: 'Connection settings are unavailable' })
}

function badSettings(message: string) {
  return createError({ statusCode: 400, statusMessage: 'Invalid connection settings', message })
}

function assertPrivateDirectory(directory: string) {
  const info = statSync(directory)
  const uid = process.getuid?.()
  if (!info.isDirectory() || (uid !== undefined && (info.uid !== uid || (info.mode & 0o077)))) {
    throw settingsUnavailable()
  }
}

/** Адрес из внутренней сети (кроме loopback — его разбирает вызывающий). */
export function isPrivateAddress(address: string): boolean {
  const host = address.replace(/^\[|\]$/g, '').toLowerCase()
  if (isIP(host) === 4) {
    const [a, b] = host.split('.').map(Number) as [number, number]
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
  }
  if (isIP(host) === 6) {
    if (host === '::' || host === '::1') return true
    const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPrivateAddress(mapped[1]!)
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(host)
  }
  return false
}

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host === '::1' || /^127\./.test(host)
}

/**
 * Проверяет и нормализует адрес API: https (http — только для своего прокси на localhost),
 * без логина в адресе, query и #, без внутренних IP; /v1 и / на конце убираются.
 */
export function normalizeBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 300) throw badSettings('Укажите адрес API.')
  let url: URL
  try { url = new URL(raw.trim()) } catch { throw badSettings('Адрес API должен начинаться с https://') }
  const loopback = isLoopbackHost(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw badSettings('Адрес API должен начинаться с https:// (http:// — только для localhost).')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw badSettings('В адресе API не должно быть логина, параметров (?…) и #.')
  }
  if (!loopback && (isPrivateAddress(url.hostname) || /\.(local|internal|lan)$/i.test(url.hostname) || !url.hostname.includes('.'))) {
    throw badSettings('Адреса внутренней сети для API не поддерживаются.')
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/+$/, '')
  return url.origin + path
}

function cleanModel(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return
  if (typeof value !== 'string') throw badSettings(`Поле «${field}»: неверное значение.`)
  const model = value.trim()
  if (!model) return
  if (!providerModelIdPattern.test(model)) throw badSettings(`Поле «${field}»: недопустимое имя модели.`)
  return model
}

/** Разбирает блок provider из формы. null или {} без адреса — отключить сервис. */
export function parseProvider(input: unknown): ProviderSettings | undefined {
  if (input === null || input === undefined) return
  if (typeof input !== 'object' || Array.isArray(input)) throw badSettings('Неверные настройки сервиса.')
  const record = input as Record<string, unknown>
  const allowed = new Set(['baseUrl', 'auth', 'compat', ...providerModelKeys])
  if (Object.keys(record).some(key => !allowed.has(key))) throw badSettings('Неверные настройки сервиса.')
  if (record.baseUrl === undefined || record.baseUrl === '') return
  const auth = record.auth ?? 'bearer'
  if (auth !== 'bearer' && auth !== 'x-api-key') throw badSettings('Неизвестный способ передачи ключа.')
  if (record.compat !== undefined && typeof record.compat !== 'boolean') throw badSettings('Неверные настройки сервиса.')
  const provider: ProviderSettings = { baseUrl: normalizeBaseUrl(record.baseUrl), auth }
  const labels: Record<typeof providerModelKeys[number], string> = {
    model: 'Модель', opusModel: 'Слот Opus', sonnetModel: 'Слот Sonnet', haikuModel: 'Слот Haiku', subagentModel: 'Модель субагентов',
  }
  for (const key of providerModelKeys) {
    const model = cleanModel(record[key], labels[key])
    if (model) provider[key] = model
  }
  if (record.compat) provider.compat = true
  return provider
}

function readSavedSettings(path: string): SavedSettings | undefined {
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (!entry) return
  if (!entry.isFile()) throw settingsUnavailable()

  assertPrivateDirectory(dirname(path))
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    const uid = process.getuid?.()
    if (!info.isFile() || info.nlink !== 1 || info.size > maxSettingsBytes
      || (uid !== undefined && (info.uid !== uid || (info.mode & 0o077)))) {
      throw settingsUnavailable()
    }

    const settings = JSON.parse(readFileSync(fd, 'utf8')) as Partial<SavedSettings> | null
    if (!settings || (settings.mode !== 'claude' && settings.mode !== 'subscription')
      || (settings.apiKey !== undefined && (typeof settings.apiKey !== 'string' || !apiKeyPattern.test(settings.apiKey)))) {
      throw settingsUnavailable()
    }
    // Файл пишет только панель, но проверяем блок сервиса тем же разбором, что и форму.
    const provider = settings.provider === undefined ? undefined : parseProvider(settings.provider)
    return { mode: settings.mode, apiKey: settings.apiKey, provider }
  } finally {
    closeSync(fd)
  }
}

export function getConnectionSettings(): ConnectionSettings {
  const defaultMode = process.env.WORKSPACE_ASSISTANT_MODE ?? 'claude'
  if (defaultMode === 'demo') return { mode: 'demo' }

  try {
    const saved = readSavedSettings(settingsPath())
    const mode = saved?.mode ?? defaultMode
    if (mode !== 'claude' && mode !== 'subscription') throw settingsUnavailable()
    const apiKey = saved?.apiKey ?? (process.env.ANTHROPIC_API_KEY?.trim() || undefined)
    return { mode, apiKey, provider: saved?.provider }
  } catch {
    // Filesystem and JSON errors can include file contents. Keep them out of HTTP responses.
    throw settingsUnavailable()
  }
}

/** Сохранённый ключ API — для проверки сервиса из формы, когда новый ключ не введён. */
export function savedApiKey(): string | undefined {
  try { return getConnectionSettings().apiKey } catch { return undefined }
}

export function isValidApiKey(value: unknown): value is string {
  return typeof value === 'string' && apiKeyPattern.test(value)
}

export function saveConnectionSettings(body: unknown) {
  if (process.env.WORKSPACE_ASSISTANT_MODE === 'demo') {
    throw createError({ statusCode: 403, statusMessage: 'Connection settings are read-only in demo mode' })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => key !== 'mode' && key !== 'apiKey' && key !== 'provider')) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid connection settings' })
  }
  const mode = 'mode' in body ? body.mode : undefined
  const apiKey = 'apiKey' in body && typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined
  if ((mode !== 'claude' && mode !== 'subscription')
    || ('apiKey' in body && (mode !== 'claude' || !apiKey || !apiKeyPattern.test(apiKey)))) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid connection mode or API key' })
  }
  // provider: не передан — оставить как было; null — отключить; объект — заменить.
  const providerGiven = 'provider' in body
  const provider = providerGiven ? parseProvider((body as Record<string, unknown>).provider) : undefined

  // Keep the read and replacement synchronous within the single workspace process.
  const path = settingsPath()
  try {
    const directory = dirname(path)
    assertPrivateDirectory(directory)
    const previous = readSavedSettings(path)
    const updated: SavedSettings = {
      mode,
      apiKey: apiKey ?? previous?.apiKey,
      provider: providerGiven ? provider : previous?.provider,
    }
    const temporary = join(directory, '.assistant-settings-' + randomUUID())
    const fd = openSync(temporary, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, JSON.stringify(updated) + '\n', 'utf8')
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      renameSync(temporary, path)
    } finally {
      rmSync(temporary, { force: true })
    }
  } catch {
    throw settingsUnavailable()
  }
}
