/**
 * Разбор ошибок API модели (п. 5.1–5.2 плана 0.9.7).
 * Раньше любая ошибка превращалась в «Проверьте подключение», а настоящая причина терялась.
 * Модуль без зависимостей от Nuxt — его проверяют tests/api-errors.test.ts.
 */

export type ApiFailureKind =
  | 'too_large' // запрос больше лимита API (413, request_too_large)
  | 'images' // слишком много картинок или они слишком крупные для запроса с многими картинками
  | 'context' // история чата не помещается в окно модели
  | 'auth' // ключ не подошёл, вход по подписке истёк
  | 'billing' // закончились деньги на счёте
  | 'rate_limit' // слишком часто
  | 'overloaded' // сервис перегружен
  | 'model' // модель не найдена у провайдера
  | 'invalid' // другой неверный запрос
  | 'server' // ошибка на стороне сервиса
  | 'max_turns' // модель исчерпала лимит шагов за один ответ
  | 'unknown'

export class AssistantApiError extends Error {
  readonly kind: ApiFailureKind
  /** Короткий технический текст для журнала (без ключей). */
  readonly detail: string
  constructor(kind: ApiFailureKind, detail: string) {
    super(apiFailureMessage(kind))
    this.name = 'AssistantApiError'
    this.kind = kind
    this.detail = detail
  }
}

/** Ошибки, после которых сохранённая сессия чата уже не продолжится: её нужно сбросить. */
export function poisonsSession(kind: ApiFailureKind): boolean {
  return kind === 'too_large' || kind === 'images' || kind === 'context'
}

const byCode: Record<string, ApiFailureKind> = {
  authentication_failed: 'auth',
  oauth_org_not_allowed: 'auth',
  account_on_hold: 'auth',
  verification_required: 'auth',
  cloud_credential_error: 'auth',
  billing_error: 'billing',
  rate_limit: 'rate_limit',
  overloaded: 'overloaded',
  model_not_found: 'model',
  server_error: 'server',
}

/** Определяет вид ошибки по коду SDK и тексту ответа API. Текст важнее: invalid_request бывает разным. */
export function classifyApiFailure(code: string | undefined, text: string): ApiFailureKind {
  const t = text.toLowerCase()
  if (t.includes('error_max_turns')) return 'max_turns'
  if (/many-image|too many images|image dimensions|images? exceed|image.*(too large|exceeds)|could not process image/.test(t)) return 'images'
  if (/\b413\b|request_too_large|request too large|request size exceeds|payload too large|request entity too large/.test(t)) return 'too_large'
  if (/prompt is too long|context.?(length|window)|too many tokens|maximum context|input is too long/.test(t)) return 'context'
  if (code && byCode[code]) return byCode[code]
  if (/\b401\b|authentication_error|invalid (x-)?api.?key|invalid bearer|oauth token/.test(t)) return 'auth'
  if (/credit balance|billing|insufficient (balance|funds|quota)|\b402\b/.test(t)) return 'billing'
  if (/\b429\b|rate.?limit/.test(t)) return 'rate_limit'
  if (/\b529\b|overloaded/.test(t)) return 'overloaded'
  if (/model.*not (found|exist)|not_found_error.*model|unknown model/.test(t)) return 'model'
  if (/\b5\d\d\b|api_error|internal server error|bad gateway|service unavailable/.test(t)) return 'server'
  if (code === 'invalid_request' || /\b400\b|invalid_request/.test(t)) return 'invalid'
  return 'unknown'
}

export function apiFailureMessage(kind: ApiFailureKind): string {
  switch (kind) {
    case 'too_large': return 'Запрос к модели получился слишком большим: в истории чата много картинок или файлов.'
    case 'images': return 'В истории чата слишком много картинок или они слишком крупные для модели.'
    case 'context': return 'История чата больше не помещается в память модели.'
    case 'auth': return 'Сервис модели не принял ключ или вход. Администратор может проверить Настройки → «Подключение».'
    case 'billing': return 'Сервис модели отказал из-за оплаты: закончились средства на счёте провайдера.'
    case 'rate_limit': return 'Сервис модели просит подождать: слишком много запросов. Повторите через минуту.'
    case 'overloaded': return 'Сервис модели сейчас перегружен. Повторите чуть позже.'
    case 'model': return 'Выбранная модель недоступна у провайдера. Выберите другую модель.'
    case 'invalid': return 'Сервис модели отклонил запрос. Подробности записаны в журнал панели.'
    case 'server': return 'У сервиса модели внутренняя ошибка. Повторите чуть позже.'
    case 'max_turns': return 'Модель сделала слишком много шагов за один ответ. Напишите «продолжай» или разбейте задачу на части.'
    default: return 'Ответ модели не удалось получить. Подробности записаны в журнал панели.'
  }
}

/** Текст для журнала: одна строка, не длиннее 500 символов, без ключей и токенов. */
export function redactDetail(text: string): string {
  return text
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/(bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1***')
    .replace(/("?(api[_-]?key|authorization|x-api-key)"?\s*[:=]\s*"?)[^"\s,}]+/gi, '$1***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500)
}
