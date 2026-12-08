import { getDatabase } from './database'

/**
 * Коннекторы claude.ai (Gmail, Drive, Claude Docs…) — по логике десктопного приложения:
 * каждый вызов инструмента коннектора спрашивает «Разрешить один раз / Разрешать всегда / Отклонить».
 * «Разрешать всегда» запоминается для учётки и конкретного инструмента (сервер + имя инструмента).
 * Хранится в app_settings под ключом connectors:<id учётки>.
 */
type Stored = { allow: Record<string, string> }
const maxEntries = 300

function key(userId: string) { return `connectors:${userId}` }

function read(userId: string): Stored {
  const row = getDatabase().prepare('SELECT value FROM app_settings WHERE key = ?').get(key(userId)) as { value: string } | undefined
  try {
    const parsed = row ? JSON.parse(row.value) as Partial<Stored> : {}
    const allow = parsed.allow && typeof parsed.allow === 'object' && !Array.isArray(parsed.allow) ? parsed.allow : {}
    return { allow: Object.fromEntries(Object.entries(allow).filter(([, value]) => typeof value === 'string')) }
  } catch {
    return { allow: {} }
  }
}

function write(userId: string, value: Stored) {
  getDatabase().prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key(userId), JSON.stringify(value))
}

/** Ключ разрешения: имя сервера коннектора и имя инструмента. */
export function connectorToolKey(server: string, tool: string) {
  return server + '\u0000' + tool
}

export function connectorAlwaysAllowed(userId: string, server: string, tool: string): boolean {
  return Boolean(read(userId).allow[connectorToolKey(server, tool)])
}

export function allowConnectorAlways(userId: string, server: string, tool: string) {
  const stored = read(userId)
  if (Object.keys(stored.allow).length >= maxEntries) return
  stored.allow[connectorToolKey(server, tool)] = new Date().toISOString()
  write(userId, stored)
}

export function listConnectorPermissions(userId: string): { server: string; tool: string; since: string }[] {
  return Object.entries(read(userId).allow).map(([entry, since]) => {
    const [server = '', tool = ''] = entry.split('\u0000')
    return { server, tool, since }
  })
}

export function resetConnectorPermissions(userId: string) {
  getDatabase().prepare('DELETE FROM app_settings WHERE key = ?').run(key(userId))
}
