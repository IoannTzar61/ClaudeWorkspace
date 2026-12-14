import { constants, createWriteStream, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { copyFile, link, open } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { basename, join, relative, sep } from 'node:path'
import { createError } from 'h3'
import { getDatabase } from './database'
import { adoptFile, attachmentForDownload, maxUploadBytes, type Attachment } from './attachments'
import { foldersRoot, type FolderOwner } from './folders'

/**
 * v0.9.7: «Файл с сервера» (кнопка 🗂 у поля ввода). Приложить к сообщению то, что уже лежит на сервере:
 * - прошлые вложения учётки из всех её чатов (свои и отданные Claude), пока их не удалили по сроку (30 дней);
 * - файлы из папки учётки /srv/workspace/<логин> (туда же попадают её загрузки и то, что сделал Claude).
 * Каждая учётка видит только своё. Файл становится новым вложением чата (adoptFile): прошлое вложение —
 * жёсткой ссылкой (мгновенно, без второй копии на диске), файл из папки — копией (его потом могут изменить).
 */

const maxRecent = 300
const maxEntries = 500

function inside(path: string, root: string) {
  return path === root || path.startsWith(root + sep)
}

// ---------- Прошлые вложения ----------

export type RecentFile = {
  id: string
  name: string
  size: number
  /** in — прислал пользователь, out — отдал Claude. */
  direction: 'in' | 'out'
  createdAt: string
  chatId: string
  chatTitle: string
}

/** Свежие сначала; один и тот же файл (имя и размер), приложенный много раз, — один раз. */
export function recentFiles(userId: string): RecentFile[] {
  const rows = getDatabase().prepare(`
    SELECT f.id, f.name, f.size, f.direction, f.created_at, c.id AS chat_id, c.title
    FROM attachments f JOIN chats c ON c.id = f.chat_id
    WHERE c.user_id = ? AND f.path != '' AND f.message_id IS NOT NULL
    ORDER BY f.created_at DESC, f.rowid DESC LIMIT 2000
  `).all(userId) as Array<{ id: string; name: string; size: number; direction: 'in' | 'out'; created_at: string; chat_id: string; title: string }>
  const seen = new Set<string>()
  const files: RecentFile[] = []
  for (const row of rows) {
    const key = row.name + '\0' + row.size
    if (seen.has(key)) continue
    seen.add(key)
    files.push({
      id: row.id, name: row.name, size: Number(row.size), direction: row.direction,
      createdAt: row.created_at, chatId: row.chat_id, chatTitle: row.title,
    })
    if (files.length >= maxRecent) break
  }
  return files
}

/** Прошлое вложение (своё) → новое вложение чата. */
export async function attachStoredFile(userId: string, chatId: string, id: unknown): Promise<Attachment> {
  const { row } = attachmentForDownload(userId, typeof id === 'string' ? id : undefined)
  return adoptFile(chatId, row.name, Number(row.size), async (temporary) => {
    // Тот же диск — ссылка; если нет (другая ФС) — обычная копия.
    try {
      await link(row.path, temporary)
    } catch {
      await copyFile(row.path, temporary, constants.COPYFILE_EXCL)
    }
  })
}

// ---------- Папка учётки ----------

function areaOf(owner: FolderOwner) {
  return join(foldersRoot, owner.username.toLowerCase())
}

/** Настоящий путь папки учётки или null, если её ещё нет. Папка, подменённая ссылкой наружу, не годится. */
function areaReal(owner: FolderOwner): string | null {
  let root: string
  let area: string
  try {
    root = realpathSync(foldersRoot)
    area = realpathSync(areaOf(owner))
  } catch {
    return null
  }
  if (area === root || !inside(area, root)) return null
  return lstatSync(area).isDirectory() ? area : null
}

/** Путь внутри папки учётки: относительный, без «..». */
function cleanRelative(input: unknown): string {
  if (input === undefined || input === null || input === '') return ''
  if (typeof input !== 'string' || input.length > 1024 || input.includes('\0')) {
    throw createError({ statusCode: 400, message: 'Неверный путь.' })
  }
  const parts = input.split('/').filter(part => part && part !== '.')
  if (parts.includes('..')) throw createError({ statusCode: 400, message: 'Неверный путь.' })
  return parts.join('/')
}

export type AreaEntry = { name: string; path: string; dir: boolean; size: number; modified: string }
export type AreaListing = { root: string; path: string; entries: AreaEntry[]; truncated: boolean }

/** Одна папка внутри области учётки: сначала папки, потом файлы. Ссылки и скрытые файлы не показываем. */
export function areaListing(owner: FolderOwner, input: unknown): AreaListing {
  const root = areaOf(owner)
  const rel = cleanRelative(input)
  const area = areaReal(owner)
  if (!area) return { root, path: '', entries: [], truncated: false }
  let directory: string
  try {
    directory = realpathSync(join(area, rel))
  } catch {
    throw createError({ statusCode: 404, message: 'Папка не найдена.' })
  }
  if (!inside(directory, area) || !lstatSync(directory).isDirectory()) {
    throw createError({ statusCode: 404, message: 'Папка не найдена.' })
  }
  const entries: AreaEntry[] = []
  for (const name of readdirSync(directory)) {
    if (name.startsWith('.')) continue
    const full = join(directory, name)
    let info
    try { info = lstatSync(full) } catch { continue }
    if (!info.isFile() && !info.isDirectory()) continue
    entries.push({
      name, path: relative(area, full).split(sep).join('/'), dir: info.isDirectory(),
      size: info.isFile() ? info.size : 0, modified: info.mtime.toISOString(),
    })
  }
  entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'ru', { numeric: true }))
  return {
    root, path: relative(area, directory).split(sep).join('/'),
    entries: entries.slice(0, maxEntries), truncated: entries.length > maxEntries,
  }
}

/**
 * Файл из папки учётки → новое вложение чата (копия). Открываем без перехода по ссылке (O_NOFOLLOW),
 * потом проверяем настоящий путь уже открытого файла: промежуточную папку могли подменить ссылкой.
 */
export async function attachAreaFile(owner: FolderOwner, chatId: string, input: unknown): Promise<Attachment> {
  const area = areaReal(owner)
  const rel = cleanRelative(input)
  if (!area || !rel) throw createError({ statusCode: 404, message: 'Файл не найден.' })
  let handle
  try {
    handle = await open(join(area, rel), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch {
    throw createError({ statusCode: 404, message: 'Файл не найден.' })
  }
  try {
    const actual = realpathSync('/proc/self/fd/' + handle.fd)
    if (!inside(actual, area)) throw createError({ statusCode: 403, message: 'Файл вне вашей папки.' })
    const info = await handle.stat()
    if (!info.isFile()) throw createError({ statusCode: 400, message: 'Это не обычный файл.' })
    if (!info.size) throw createError({ statusCode: 400, message: 'Файл пустой.' })
    if (info.size > maxUploadBytes) throw createError({ statusCode: 413, message: 'Файл больше 2 ГБ.' })
    const file = handle
    // Копируем ровно столько байт, сколько было при проверке: файл могут дописывать прямо сейчас.
    return await adoptFile(chatId, basename(actual), info.size, temporary => pipeline(
      file.createReadStream({ start: 0, end: info.size - 1, autoClose: false }),
      createWriteStream(temporary, { flags: 'wx', mode: 0o600 }),
    ))
  } finally {
    await handle.close()
  }
}
