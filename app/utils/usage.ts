// Типы и форматирование расхода и лимитов. Вынесено из app.vue в 0.9.7 (автоимпорт Nuxt).
export type PlanWindow = { key: string; label: string; percent: number; resetsAt: string | null; severity: 'normal' | 'warning' | 'critical' }
export type PlanLimits = {
  available: boolean
  plan: string | null
  windows: PlanWindow[]
  extra: { enabled: boolean; usedCents: number | null; limitCents: number | null } | null
  blockedUntil: string | null
  checkedAt: string | null
  error: string | null
}
export type UsageTotals = { turns: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number }
export type UsageReport = {
  mode: string
  limits: PlanLimits
  periods: { today: UsageTotals; week: UsageTotals; month: UsageTotals; all: UsageTotals }
  models: Array<UsageTotals & { model: string }>
  chats: Array<UsageTotals & { id: string; title: string }>
  days: Array<{ day: string; costUsd: number; tokens: number }>
}

export function severityClass(severity: string) {
  return severity === 'critical' ? 'meter-danger' : severity === 'warning' ? 'meter-warn' : ''
}

export function formatPercent(value: number) {
  return (value < 10 && value % 1 ? value.toFixed(1) : String(Math.round(value))).replace('.', ',') + '%'
}

export function formatReset(iso: string) {
  const at = new Date(iso)
  const left = at.getTime() - Date.now()
  if (Number.isNaN(left)) return ''
  if (left <= 0) return 'уже сейчас'
  const minutes = Math.round(left / 60_000)
  const time = at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (minutes < 60) return `через ${minutes} мин (${time})`
  if (minutes < 24 * 60) return `через ${Math.floor(minutes / 60)} ч ${minutes % 60} мин (${time})`
  return at.toLocaleString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function formatTokens(value: number) {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1).replace('.', ',') + ' млн'
  if (value >= 1_000) return (value / 1_000).toFixed(value >= 10_000 ? 0 : 1).replace('.', ',') + ' тыс.'
  return String(value)
}

export function formatUsd(value: number) {
  return '$' + (value >= 100 ? value.toFixed(0) : value >= 1 ? value.toFixed(2) : value.toFixed(3)).replace('.', ',')
}

export function totalTokens(item: UsageTotals) {
  return item.inputTokens + item.outputTokens + item.cacheReadTokens + item.cacheWriteTokens
}
