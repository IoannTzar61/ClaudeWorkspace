import { lookup } from 'node:dns/promises'
import { createError } from 'h3'
import {
  getConnectionSettings, isLoopbackHost, isPrivateAddress, isValidApiKey, normalizeBaseUrl, providerModelIdPattern,
  type ProviderAuth, type ProviderSettings,
} from './connection-settings'

/**
 * Модели совместимого сервиса (0.9.4): GET {baseUrl}/v1/models.
 * Понимает ответ и в формате Anthropic ({data:[{id, display_name}]}), и в формате OpenAI ({data:[{id}]}).
 */
export type ProviderModel = { id: string; label: string; claude: boolean }
type Target = { baseUrl: string; auth: ProviderAuth; apiKey?: string }

const cacheMs = 10 * 60_000
const maxModels = 300
const maxBodyBytes = 1024 * 1024
let cache: { key: string; at: number; models: ProviderModel[] } | null = null

/** Префикс моделей сервиса в настройках чатов и агентов: m:<id>. */
export const providerModelPrefix = 'm:'
export function isProviderModelChoice(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(providerModelPrefix)
    && providerModelIdPattern.test(value.slice(providerModelPrefix.length))
}

export function activeProvider(): (ProviderSettings & { apiKey: string }) | undefined {
  try {
    const { mode, apiKey, provider } = getConnectionSettings()
    if (mode !== 'claude' || !provider || !apiKey) return
    return { ...provider, apiKey }
  } catch {
    return undefined
  }
}

/** Адрес, способ передачи и ключ для кнопок формы: из полей формы, иначе сохранённые. Новый ключ не сохраняется. */
export function providerTarget(body: unknown): Target {
  const record = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
  let saved: ReturnType<typeof getConnectionSettings> | undefined
  try { saved = getConnectionSettings() } catch { saved = undefined }
  const rawUrl = typeof record.baseUrl === 'string' && record.baseUrl.trim() ? record.baseUrl : saved?.provider?.baseUrl
  if (!rawUrl) throw createError({ statusCode: 400, message: 'Укажите адрес API сервиса.' })
  const baseUrl = normalizeBaseUrl(rawUrl)
  const auth: ProviderAuth = record.auth === 'x-api-key' || record.auth === 'bearer' ? record.auth : saved?.provider?.auth ?? 'bearer'
  const typed = typeof record.apiKey === 'string' ? record.apiKey.trim() : ''
  if (typed && !isValidApiKey(typed)) throw createError({ statusCode: 400, message: 'Ключ должен быть без пробелов, от 16 до 512 символов.' })
  return { baseUrl, auth, apiKey: typed || saved?.apiKey }
}

function authHeaders(target: Target): Record<string, string> {
  const headers: Record<string, string> = { 'anthropic-version': '2023-06-01', accept: 'application/json' }
  if (target.apiKey) {
    if (target.auth === 'bearer') headers.authorization = 'Bearer ' + target.apiKey
    else headers['x-api-key'] = target.apiKey
  }
  return headers
}

/** Защита от подмены DNS: имя сервиса не должно указывать во внутреннюю сеть. */
async function assertPublicTarget(baseUrl: string) {
  const { hostname } = new URL(baseUrl)
  if (isLoopbackHost(hostname)) return
  let addresses: Array<{ address: string }>
  try {
    addresses = await lookup(hostname.replace(/^\[|\]$/g, ''), { all: true })
  } catch {
    throw createError({ statusCode: 502, message: 'Не удалось найти адрес сервиса (DNS).' })
  }
  if (!addresses.length || addresses.some(entry => isPrivateAddress(entry.address))) {
    throw createError({ statusCode: 400, message: 'Адрес сервиса указывает во внутреннюю сеть.' })
  }
}

async function readLimited(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBodyBytes) {
      await reader.cancel()
      throw createError({ statusCode: 502, message: 'Сервис прислал слишком большой ответ.' })
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function providerFetch(target: Target, path: string, init: { method?: string; body?: string; timeoutMs?: number } = {}) {
  await assertPublicTarget(target.baseUrl)
  try {
    const response = await fetch(target.baseUrl + path, {
      method: init.method ?? 'GET',
      headers: { ...authHeaders(target), ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body,
      redirect: 'error',
      signal: AbortSignal.timeout(init.timeoutMs ?? 10_000),
    })
    return { status: response.status, text: await readLimited(response) }
  } catch (caught) {
    if (caught && typeof caught === 'object' && 'statusCode' in caught) throw caught
    const timeout = caught instanceof Error && caught.name === 'TimeoutError'
    throw createError({ statusCode: 502, message: timeout ? 'Сервис не ответил вовремя.' : 'Не удалось связаться с сервисом.' })
  }
}

/** Короткий текст ошибки сервиса без секретов: тип и сообщение из JSON, не больше 200 символов. */
function providerError(text: string): string {
  try {
    const body = JSON.parse(text) as { error?: { type?: unknown; message?: unknown } | string; message?: unknown }
    const error = typeof body.error === 'object' ? body.error : undefined
    const parts = [error?.type, error?.message ?? body.message ?? (typeof body.error === 'string' ? body.error : undefined)]
      .filter((part): part is string => typeof part === 'string' && Boolean(part))
    return parts.join(': ').replace(/sk-[\w.-]{6,}/g, 'sk-…').slice(0, 200)
  } catch {
    return ''
  }
}

function parseModels(text: string): ProviderModel[] {
  let body: unknown
  try { body = JSON.parse(text) } catch { throw createError({ statusCode: 502, message: 'Сервис вернул не JSON вместо списка моделей.' }) }
  const list = body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data)
    ? (body as { data: unknown[] }).data
    : Array.isArray((body as { models?: unknown })?.models) ? (body as { models: unknown[] }).models : null
  if (!list) throw createError({ statusCode: 502, message: 'Сервис не отдал список моделей в известном формате.' })
  const seen = new Set<string>()
  const models: ProviderModel[] = []
  for (const item of list.slice(0, maxModels * 2)) {
    const id = typeof item === 'string' ? item : (item as { id?: unknown })?.id
    if (typeof id !== 'string' || !providerModelIdPattern.test(id) || seen.has(id)) continue
    seen.add(id)
    const display = (item as { display_name?: unknown })?.display_name
    const label = typeof display === 'string' && display.trim() && display.length <= 80 ? display.trim() : id
    models.push({ id, label, claude: /claude/i.test(id) })
    if (models.length >= maxModels) break
  }
  // Claude — первыми, внутри групп по алфавиту.
  return models.sort((a, b) => Number(b.claude) - Number(a.claude) || a.id.localeCompare(b.id))
}

export async function fetchProviderModels(target: Target, fresh = false): Promise<ProviderModel[]> {
  const key = target.baseUrl + '|' + target.auth + '|' + (target.apiKey ? target.apiKey.slice(-6) : '')
  if (!fresh && cache && cache.key === key && Date.now() - cache.at < cacheMs) return cache.models
  const { status, text } = await providerFetch(target, '/v1/models')
  if (status === 401 || status === 403) {
    throw createError({ statusCode: 502, message: 'Сервис не принял ключ при запросе списка моделей. Проверьте ключ и способ его передачи.' })
  }
  if (status === 404) throw createError({ statusCode: 502, message: 'У сервиса нет списка моделей (/v1/models). Имена моделей можно ввести вручную.' })
  if (status < 200 || status >= 300) {
    throw createError({ statusCode: 502, message: `Сервис ответил ${status} на запрос списка моделей. ${providerError(text)}`.trim() })
  }
  const models = parseModels(text)
  cache = { key, at: Date.now(), models }
  return models
}

/** Модели сервиса для выбора в чате (по сохранённым настройкам). Ошибки — пустой список. */
export async function configuredProviderModels(): Promise<{ provider: string | null; models: ProviderModel[] }> {
  const provider = activeProvider()
  if (!provider) return { provider: null, models: [] }
  const host = new URL(provider.baseUrl).host
  try {
    return { provider: host, models: await fetchProviderModels(provider) }
  } catch {
    // Список не загрузился — оставляем хотя бы модели, явно указанные в настройках.
    const own = [provider.model, provider.opusModel, provider.sonnetModel, provider.haikuModel, provider.subagentModel]
      .filter((id, index, all): id is string => Boolean(id) && all.indexOf(id) === index)
    return { provider: host, models: own.map(id => ({ id, label: id, claude: /claude/i.test(id) })) }
  }
}

/**
 * Проверка подключения: один короткий запрос /v1/messages (max_tokens 16, без инструментов).
 * Стоит сотни токенов, а не миллионы, как полный шаг агента.
 */
export async function testProvider(target: Target & { model: string }): Promise<{ ok: boolean; status: number; model: string; message: string }> {
  if (!target.apiKey) throw createError({ statusCode: 400, message: 'Сначала введите или сохраните ключ.' })
  const body = JSON.stringify({ model: target.model, max_tokens: 16, messages: [{ role: 'user', content: 'Ответь одним словом: OK' }] })
  const { status, text } = await providerFetch(target, '/v1/messages', { method: 'POST', body, timeoutMs: 60_000 })
  if (status >= 200 && status < 300) {
    try {
      const reply = JSON.parse(text) as { model?: unknown; content?: Array<{ type?: string; text?: string }> }
      const answer = (reply.content ?? []).map(block => block.type === 'text' ? block.text ?? '' : '').join('').trim().slice(0, 80)
      const model = typeof reply.model === 'string' ? reply.model.slice(0, 120) : target.model
      return { ok: true, status, model, message: answer ? `Ответ: «${answer}»` : 'Сервис ответил без текста.' }
    } catch {
      return { ok: false, status, model: target.model, message: 'Сервис ответил, но не в формате Anthropic.' }
    }
  }
  const reason = status === 401 || status === 403 ? 'ключ не принят'
    : status === 404 ? 'нет пути /v1/messages: сервис не поддерживает формат Anthropic или в адресе лишняя часть'
      : status === 429 ? 'лимит или закончился баланс'
        : status === 400 ? 'запрос отклонён (часто — неизвестная модель)'
          : 'ошибка сервиса'
  return { ok: false, status, model: target.model, message: `${status}: ${reason}. ${providerError(text)}`.trim() }
}
