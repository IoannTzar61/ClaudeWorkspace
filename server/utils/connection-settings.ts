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
import { dirname, join, resolve } from 'node:path'
import { createError } from 'h3'

type LiveMode = 'claude' | 'subscription'
type SavedSettings = { mode: LiveMode; apiKey?: string }
type ConnectionSettings = { mode: LiveMode | 'demo'; apiKey?: string }

const apiKeyPattern = /^[A-Za-z0-9_-]{25,512}$/
const maxSettingsBytes = 1024

function settingsPath() {
  const database = resolve(process.env.WORKSPACE_DB_PATH || '.workspace-data/workspace.sqlite')
  return join(dirname(database), 'assistant-settings.json')
}

function settingsUnavailable() {
  return createError({ statusCode: 503, statusMessage: 'Connection settings are unavailable' })
}

function assertPrivateDirectory(directory: string) {
  const info = statSync(directory)
  const uid = process.getuid?.()
  if (!info.isDirectory() || (uid !== undefined && (info.uid !== uid || (info.mode & 0o077)))) {
    throw settingsUnavailable()
  }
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
    return { mode: settings.mode, apiKey: settings.apiKey }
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
    return { mode, apiKey }
  } catch {
    // Filesystem and JSON errors can include file contents. Keep them out of HTTP responses.
    throw settingsUnavailable()
  }
}

export function saveConnectionSettings(body: unknown) {
  if (process.env.WORKSPACE_ASSISTANT_MODE === 'demo') {
    throw createError({ statusCode: 403, statusMessage: 'Connection settings are read-only in demo mode' })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => key !== 'mode' && key !== 'apiKey')) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid connection settings' })
  }
  const mode = 'mode' in body ? body.mode : undefined
  const apiKey = 'apiKey' in body && typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined
  if ((mode !== 'claude' && mode !== 'subscription')
    || ('apiKey' in body && (mode !== 'claude' || !apiKey || !apiKeyPattern.test(apiKey)))) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid connection mode or API key' })
  }

  // Keep the read and replacement synchronous within the single workspace process.
  const path = settingsPath()
  try {
    const directory = dirname(path)
    assertPrivateDirectory(directory)
    const previous = readSavedSettings(path)
    const updated: SavedSettings = { mode, apiKey: apiKey ?? previous?.apiKey }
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
