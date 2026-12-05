import { getDatabase } from './database'

/** Расход одного ответа по одной модели. */
export type UsageEntry = {
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number
}

export type TurnUsage = { entries: UsageEntry[]; durationMs: number }

type Totals = {
  turns: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

function money(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** Разбирает modelUsage из события result SDK. Если его нет — общий usage под именем модели ответа. */
export function usageFromResult(result: Record<string, unknown>, fallbackModel: string): TurnUsage {
  const entries: UsageEntry[] = []
  const perModel = result.modelUsage
  if (perModel && typeof perModel === 'object') {
    for (const [model, raw] of Object.entries(perModel as Record<string, Record<string, unknown>>).slice(0, 10)) {
      if (!raw || typeof raw !== 'object') continue
      entries.push({
        model: model.slice(0, 80),
        inputTokens: count(raw.inputTokens),
        outputTokens: count(raw.outputTokens),
        cacheReadTokens: count(raw.cacheReadInputTokens),
        cacheWriteTokens: count(raw.cacheCreationInputTokens),
        costUsd: money(raw.costUSD),
      })
    }
  }
  if (!entries.length && result.usage && typeof result.usage === 'object') {
    const usage = result.usage as Record<string, unknown>
    entries.push({
      model: (fallbackModel || 'unknown').slice(0, 80),
      inputTokens: count(usage.input_tokens),
      outputTokens: count(usage.output_tokens),
      cacheReadTokens: count(usage.cache_read_input_tokens),
      cacheWriteTokens: count(usage.cache_creation_input_tokens),
      costUsd: money(result.total_cost_usd),
    })
  }
  return { entries, durationMs: count(result.duration_ms) }
}

export function recordUsage(userId: string, chatId: string | null, mode: string, usage: TurnUsage) {
  if (!usage.entries.length) return
  const db = getDatabase()
  const insert = db.prepare(`INSERT INTO usage_log
    (chat_id, model, mode, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, duration_ms, created_at, user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const now = new Date().toISOString()
  // Время ответа пишем только в первую строку, чтобы при нескольких моделях оно не удваивалось.
  usage.entries.forEach((entry, index) => insert.run(
    chatId, entry.model, mode.slice(0, 20), entry.inputTokens, entry.outputTokens,
    entry.cacheReadTokens, entry.cacheWriteTokens, entry.costUsd, index ? 0 : usage.durationMs, now, userId,
  ))
}

// Строки одного ответа (по разным моделям) записаны с одинаковым временем и чатом.
const totalsSql = `COUNT(DISTINCT created_at || '|' || IFNULL(chat_id, '')) AS turns,
  IFNULL(SUM(input_tokens), 0) AS inputTokens, IFNULL(SUM(output_tokens), 0) AS outputTokens,
  IFNULL(SUM(cache_read_tokens), 0) AS cacheReadTokens, IFNULL(SUM(cache_write_tokens), 0) AS cacheWriteTokens,
  IFNULL(SUM(cost_usd), 0) AS costUsd`

function startOfToday(): string {
  const day = new Date()
  day.setHours(0, 0, 0, 0)
  return day.toISOString()
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString()
}

/**
 * Сводка расхода. userId — только эта учётка; null — все (для администратора,
 * тогда добавляется разбивка по пользователям). Самые затратные чаты — всегда только свои.
 */
export function usageSummary(userId: string | null, ownId: string) {
  const db = getDatabase()
  const scope = userId ? ' AND usage_log.user_id = ?' : ''
  const args = (since: string) => userId ? [since, userId] : [since]
  const totals = (since: string) => db.prepare(`SELECT ${totalsSql} FROM usage_log WHERE created_at >= ?${scope}`).get(...args(since)) as Totals
  const month = daysAgo(30)
  return {
    periods: {
      today: totals(startOfToday()),
      week: totals(daysAgo(7)),
      month: totals(month),
      all: totals(''),
    },
    models: db.prepare(`SELECT model, ${totalsSql} FROM usage_log WHERE created_at >= ?${scope}
      GROUP BY model ORDER BY costUsd DESC, outputTokens DESC LIMIT 10`).all(...args(month)) as Array<Totals & { model: string }>,
    chats: db.prepare(`SELECT usage_log.chat_id AS id, IFNULL(chats.title, 'Удалённый чат') AS title, ${totalsSql.replaceAll('created_at', 'usage_log.created_at')}
      FROM usage_log LEFT JOIN chats ON chats.id = usage_log.chat_id
      WHERE usage_log.created_at >= ? AND usage_log.chat_id IS NOT NULL AND usage_log.user_id = ?
      GROUP BY usage_log.chat_id ORDER BY costUsd DESC, outputTokens DESC LIMIT 8`).all(month, ownId) as Array<Totals & { id: string; title: string }>,
    days: db.prepare(`SELECT substr(created_at, 1, 10) AS day, IFNULL(SUM(cost_usd), 0) AS costUsd,
      IFNULL(SUM(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens), 0) AS tokens
      FROM usage_log WHERE created_at >= ?${scope} GROUP BY day ORDER BY day`).all(...args(daysAgo(14))) as Array<{ day: string; costUsd: number; tokens: number }>,
    ...(userId ? {} : {
      users: db.prepare(`SELECT IFNULL(users.display_name, 'Удалённая учётка') AS name, ${totalsSql.replaceAll('created_at', 'usage_log.created_at')}
        FROM usage_log LEFT JOIN users ON users.id = usage_log.user_id
        WHERE usage_log.created_at >= ? GROUP BY usage_log.user_id ORDER BY costUsd DESC, outputTokens DESC LIMIT 20`)
        .all(month) as Array<Totals & { name: string }>,
    }),
  }
}

// ---------- Лимиты подписки ----------

export type PlanWindow = {
  key: string
  label: string
  percent: number
  resetsAt: string | null
  severity: 'normal' | 'warning' | 'critical'
}

export type PlanLimits = {
  available: boolean
  plan: string | null
  windows: PlanWindow[]
  extra: { enabled: boolean; usedCents: number | null; limitCents: number | null } | null
  /** Ответ Claude, отклонённый из-за лимита: когда снова можно писать. */
  blockedUntil: string | null
  checkedAt: string | null
  error: string | null
}

let blockedUntil: { at: string; until: string } | null = null

/** Запоминает отказ по лимиту, пришедший прямо во время ответа (rate_limit_event). */
export function noteRateLimitRejection(resetsAt: string | null) {
  blockedUntil = { at: new Date().toISOString(), until: resetsAt ?? '' }
  invalidatePlanLimits()
}

export function currentBlock(): string | null {
  if (!blockedUntil) return null
  if (blockedUntil.until && Date.parse(blockedUntil.until) <= Date.now()) {
    blockedUntil = null
    return null
  }
  // Без времени сброса держим отметку 10 минут.
  if (!blockedUntil.until && Date.now() - Date.parse(blockedUntil.at) > 600_000) {
    blockedUntil = null
    return null
  }
  return blockedUntil.until || blockedUntil.at
}

const windowLabels: Record<string, string> = {
  session: '5 часов',
  five_hour: '5 часов',
  weekly_all: 'Неделя, все модели',
  seven_day: 'Неделя, все модели',
  seven_day_opus: 'Неделя, Opus',
  seven_day_sonnet: 'Неделя, Sonnet',
  seven_day_oauth_apps: 'Неделя, приложения',
}

function severityOf(value: unknown, percent: number): PlanWindow['severity'] {
  if (value === 'critical' || value === 'warning' || value === 'normal') return value
  return percent >= 90 ? 'critical' : percent >= 70 ? 'warning' : 'normal'
}

function clampPercent(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null
}

function isoOrNull(value: unknown): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null
}

/**
 * Разбирает ответ get_usage (экспериментальный API SDK, форма может меняться).
 * Предпочитаем строки сервера (limits[]), иначе — именованные окна.
 */
export function parsePlanUsage(raw: unknown): Omit<PlanLimits, 'blockedUntil' | 'checkedAt' | 'error'> {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const plan = typeof data.subscription_type === 'string' ? data.subscription_type.slice(0, 30) : null
  const limits = data.rate_limits && typeof data.rate_limits === 'object' ? data.rate_limits as Record<string, unknown> : null
  const windows: PlanWindow[] = []

  const rows = Array.isArray(limits?.limits) ? limits.limits as Array<Record<string, unknown>> : []
  for (const row of rows.slice(0, 12)) {
    const percent = clampPercent(row.percent_precise ?? row.percent)
    const kind = typeof row.kind === 'string' ? row.kind.slice(0, 40) : ''
    if (percent === null || !kind) continue
    const scope = row.scope && typeof row.scope === 'object' ? row.scope as Record<string, Record<string, unknown> | null> : null
    const scopeName = scope?.model?.display_name ?? scope?.surface?.display_name
    const label = windowLabels[kind]
      ?? (row.group === 'weekly' && typeof scopeName === 'string' ? 'Неделя, ' + scopeName.slice(0, 40) : kind)
    windows.push({
      key: kind + (typeof scopeName === 'string' ? ':' + scopeName : ''),
      label: kind === 'weekly_scoped' && typeof scopeName === 'string' ? 'Неделя, ' + scopeName.slice(0, 40) : label,
      percent,
      resetsAt: isoOrNull(row.resets_at),
      severity: severityOf(row.severity, percent),
    })
  }
  if (!windows.length && limits) {
    for (const key of ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet']) {
      const item = limits[key] as Record<string, unknown> | null | undefined
      const percent = clampPercent(item?.utilization_precise ?? item?.utilization)
      if (percent === null) continue
      windows.push({ key, label: windowLabels[key] ?? key, percent, resetsAt: isoOrNull(item?.resets_at), severity: severityOf(null, percent) })
    }
  }

  const extraRaw = limits?.extra_usage as Record<string, unknown> | null | undefined
  const extra = extraRaw && typeof extraRaw === 'object' ? {
    enabled: extraRaw.is_enabled === true,
    usedCents: typeof extraRaw.used_credits === 'number' ? extraRaw.used_credits : null,
    limitCents: typeof extraRaw.monthly_limit === 'number' ? extraRaw.monthly_limit : null,
  } : null

  return { available: data.rate_limits_available === true && windows.length > 0, plan, windows, extra }
}

type Fetcher = () => Promise<unknown>
let cache: { value: PlanLimits; until: number } | null = null
let inFlight: Promise<PlanLimits> | null = null
const cacheMs = 60_000

export function invalidatePlanLimits() {
  if (cache) cache.until = 0
}

/** Лимиты с кэшем на минуту; параллельные запросы ждут одного обращения к Claude. */
export async function planLimits(fetcher: Fetcher | null, force = false): Promise<PlanLimits> {
  if (!fetcher) {
    return { available: false, plan: null, windows: [], extra: null, blockedUntil: currentBlock(), checkedAt: null, error: null }
  }
  if (!force && cache && cache.until > Date.now()) return { ...cache.value, blockedUntil: currentBlock() }
  inFlight ??= (async () => {
    try {
      const parsed = parsePlanUsage(await fetcher())
      const value: PlanLimits = { ...parsed, blockedUntil: null, checkedAt: new Date().toISOString(), error: null }
      cache = { value, until: Date.now() + cacheMs }
      return value
    } catch {
      // Показываем прошлые данные, если они есть, и отмечаем, что обновить не удалось.
      const previous = cache?.value
      const value: PlanLimits = previous
        ? { ...previous, error: 'Не удалось обновить лимиты, показаны данные на ' + previous.checkedAt }
        : { available: false, plan: null, windows: [], extra: null, blockedUntil: null, checkedAt: null, error: 'Не удалось получить лимиты от Claude.' }
      cache = { value, until: Date.now() + 15_000 }
      return value
    } finally {
      inFlight = null
    }
  })()
  const value = await inFlight
  return { ...value, blockedUntil: currentBlock() }
}
