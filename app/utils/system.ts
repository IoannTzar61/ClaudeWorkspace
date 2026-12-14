// Ресурсы сервера: типы ответа /api/settings/system и форматирование (из app.vue, 0.9.7).
export type SystemDisk = { path: string; total: number; used: number; free: number }
export type SystemInfo = {
  hostname: string
  uptime: number
  cpu: { count: number; model: string; load: number[] }
  memory: { total: number; available: number; used: number; swapTotal: number; swapUsed: number }
  disks: SystemDisk[]
  app: { uptime: number; rss: number; node: string; uid: number | null }
  files?: number | null
  checkedAt: string
}

export function formatBytes(value: number) {
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ']
  let size = value
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++ }
  return (size >= 100 || unit === 0 ? Math.round(size) : size.toFixed(1)).toString().replace('.', ',') + ' ' + units[unit]
}

export function formatDuration(seconds: number) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds % 86400 / 3600)
  const minutes = Math.floor(seconds % 3600 / 60)
  if (days) return `${days} д ${hours} ч`
  if (hours) return `${hours} ч ${minutes} мин`
  return `${minutes} мин`
}

export function percent(part: number, total: number) {
  return total > 0 ? Math.min(100, Math.round(part / total * 100)) : 0
}

export function meterLevel(value: number) {
  return value >= 90 ? 'meter-danger' : value >= 75 ? 'meter-warn' : ''
}
