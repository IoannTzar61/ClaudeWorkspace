import { createError } from 'h3'
import { getDatabase } from './database'

/** Личные настройки оформления учётки. Хранятся в app_settings под ключом prefs:<id учётки>. */
export const themes = [
  'system', 'classic', 'light', 'dark', 'graphite', 'midnight', 'forest', 'sepia', 'nord', 'dracula', 'contrast',
] as const
export type Theme = typeof themes[number]
export const fontSizes = ['small', 'normal', 'large'] as const
export type FontSize = typeof fontSizes[number]

export type Prefs = { theme: Theme; fontSize: FontSize; compact: boolean }
const defaults: Prefs = { theme: 'classic', fontSize: 'normal', compact: false }

function key(userId: string) { return `prefs:${userId}` }

export function getPrefs(userId: string): Prefs {
  const row = getDatabase().prepare('SELECT value FROM app_settings WHERE key = ?').get(key(userId)) as { value: string } | undefined
  let stored: Record<string, unknown> = {}
  try { stored = row ? JSON.parse(row.value) : {} } catch { /* битые настройки — по умолчанию */ }
  return normalize(stored, defaults)
}

function normalize(input: Record<string, unknown>, base: Prefs): Prefs {
  return {
    theme: themes.includes(input.theme as Theme) ? input.theme as Theme : base.theme,
    fontSize: fontSizes.includes(input.fontSize as FontSize) ? input.fontSize as FontSize : base.fontSize,
    compact: typeof input.compact === 'boolean' ? input.compact : base.compact,
  }
}

export function setPrefs(userId: string, input: unknown): Prefs {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw createError({ statusCode: 400, message: 'Неверные настройки.' })
  }
  const next = normalize(input as Record<string, unknown>, getPrefs(userId))
  getDatabase().prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key(userId), JSON.stringify(next))
  return next
}

export function deletePrefs(userId: string) {
  getDatabase().prepare('DELETE FROM app_settings WHERE key = ?').run(key(userId))
}
