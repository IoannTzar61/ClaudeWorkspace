import { constants, closeSync, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync,
  realpathSync, renameSync, rmdirSync, rmSync, unlinkSync, writeSync, chmodSync, existsSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { getDatabase } from './database'

/**
 * Доверенные папки «Обычного чата» (как в десктопном приложении): Claude просит доступ к папке,
 * пользователь подтверждает, и до конца чата в ней работают чтение, создание, правка, перенос и удаление файлов.
 *
 * - Обычная учётка: только внутри своей области /srv/workspace/<логин> (WORKSPACE_FOLDERS_ROOT).
 *   Файловые операции идут от root, поэтому произвольный путь для неё был бы равен root-доступу.
 * - Главная учётка: любая папка, кроме файлов панели, её данных и юнитов, ядра и псевдо-ФС.
 *   Файлы с паролями и ключами здесь не читаются и не пишутся: для них есть Shell с подтверждением.
 *
 * Каждый путь проверяется по realpath при каждой операции: выйти из папки через «..» или
 * символьную ссылку нельзя. Разрешения хранятся в app_settings под ключом folders:<id чата>.
 */

export const foldersRoot = process.env.WORKSPACE_FOLDERS_ROOT || '/srv/workspace'
const maxFolders = 10
const maxReadBytes = 5 * 1024 * 1024
const maxListEntries = 400

export type FolderOwner = { primary: boolean; username: string }

/* ---------- Хранение разрешений ---------- */

function key(chatId: string) { return `folders:${chatId}` }

export function listChatFolders(chatId: string): string[] {
  const row = getDatabase().prepare('SELECT value FROM app_settings WHERE key = ?').get(key(chatId)) as { value: string } | undefined
  try {
    const parsed = row ? JSON.parse(row.value) as unknown : []
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && isAbsolute(item)) : []
  } catch {
    return []
  }
}

function saveChatFolders(chatId: string, folders: string[]) {
  getDatabase().prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key(chatId), JSON.stringify(folders))
}

export function resetChatFolders(chatId: string) {
  getDatabase().prepare('DELETE FROM app_settings WHERE key = ?').run(key(chatId))
}

/** Удаляет разрешения всех чатов учётки (перед удалением учётки). */
export function resetUserFolders(userId: string) {
  getDatabase().prepare("DELETE FROM app_settings WHERE key IN (SELECT 'folders:' || id FROM chats WHERE user_id = ?)").run(userId)
}

/* ---------- Защищённые пути ---------- */

const protectedRoots = [
  '/opt/claude-workspace', '/etc/claude-workspace', '/var/lib/claude-workspace',
  '/boot', '/usr/lib/modules', '/lib/modules', '/usr/lib/firmware', '/lib/firmware',
  '/proc', '/sys', '/dev', '/run',
  '/etc/sysctl.conf', '/etc/sysctl.d', '/etc/modprobe.d', '/etc/modules', '/etc/modules-load.d',
  '/etc/default/grub', '/etc/default/grub.d', '/etc/initramfs-tools', '/etc/kernel',
]
// Навыки владельца — часть /opt/claude-workspace, но их можно править (как в Shell чата).
const writableInsideProtected = ['/opt/claude-workspace/skills']
// Те же признаки паролей и ключей, что у Shell (project-sdk.ts, secretPattern).
const secretPattern = /shadow|\.ssh|id_(rsa|dsa|ecdsa|ed25519)|\.pem$|\.key$|\.p12$|app\.env|\.sqlite|cli-account|credential|\.claude|sudoers|\.netrc|\.pgpass|environ|\.htpasswd|letsencrypt|\/etc\/ssl|assistant-settings|rclone/i

function inside(path: string, root: string) {
  return path === root || path.startsWith(root === '/' ? '/' : root + sep)
}

function panelUnit(path: string) {
  return /\/systemd\//.test(path) && path.split('/').some(part => part.startsWith('claude-workspace'))
}

/** Путь сам защищён или (для удаления и переноса) содержит защищённый путь внутри. */
function protectedPath(path: string, withChildren = false): boolean {
  if (writableInsideProtected.some(root => inside(path, root))) return false
  if (protectedRoots.some(root => inside(path, root))) return true
  if (panelUnit(path)) return true
  if (withChildren && (path === '/' || protectedRoots.some(root => inside(root, path)))) return true
  return false
}

/* ---------- Проверка путей ---------- */

function userArea(owner: FolderOwner) {
  return join(foldersRoot, owner.username.toLowerCase())
}

function cleanInput(path: unknown): string {
  if (typeof path !== 'string' || !path || path.length > 1024 || path.includes('\0')) throw new Error('Неверный путь.')
  return path
}

/** Настоящий путь: realpath ближайшего существующего предка + оставшиеся (ещё не созданные) части. */
function realTarget(path: string): string {
  const absolute = resolve(path)
  let existing = absolute
  const rest: string[] = []
  while (!existsSync(existing)) {
    rest.unshift(basename(existing))
    const parent = dirname(existing)
    if (parent === existing) break
    existing = parent
  }
  return join(realpathSync(existing), ...rest)
}

/** Папка, которую можно выдать этой учётке. Возвращает настоящий путь (папку создаёт при необходимости). */
export function prepareFolder(owner: FolderOwner, input: unknown): string {
  const raw = cleanInput(input).trim()
  if (!owner.primary) {
    const area = userArea(owner)
    mkdirSync(area, { recursive: true, mode: 0o700 })
    const target = realTarget(isAbsolute(raw) ? raw : join(area, raw))
    const areaReal = realpathSync(area)
    if (!inside(target, areaReal)) throw new Error(`Папка должна быть внутри вашей области ${area}.`)
    mkdirSync(target, { recursive: true })
    const real = realpathSync(target)
    if (!inside(real, areaReal)) throw new Error('Путь ведёт за пределы вашей области.')
    return real
  }
  if (!isAbsolute(raw)) throw new Error('Укажите абсолютный путь, например /var/www/site.')
  const target = realTarget(raw)
  if (target === '/' || protectedPath(target)) throw new Error('Эта папка защищена: файлы панели, ядро или системные псевдо-ФС.')
  if (existsSync(target) && !lstatSync(target).isDirectory()) throw new Error('Это не папка.')
  return target
}

export function addChatFolder(chatId: string, folder: string): string[] {
  const folders = listChatFolders(chatId)
  if (folders.includes(folder)) return folders
  if (folders.length >= maxFolders) throw new Error(`В одном чате не больше ${maxFolders} папок. Сбросить: /folders reset.`)
  const next = [...folders, folder]
  saveChatFolders(chatId, next)
  return next
}

/** Создать выданную папку, если её ещё нет (после подтверждения). Права 0755: например, для сайтов nginx. */
export function ensureFolder(owner: FolderOwner, folder: string) {
  if (existsSync(folder)) return
  mkdirSync(folder, { recursive: true })
  if (owner.primary) chmodSync(folder, 0o755)
}

type Resolved = { path: string; folder: string }

/**
 * Проверяет путь операции: внутри одной из выданных папок (по realpath), не защищён, не секрет.
 * Папки из хранилища тоже перепроверяются: их могли заменить ссылкой после выдачи.
 */
function resolveInFolders(owner: FolderOwner, folders: string[], input: unknown, withChildren = false): Resolved {
  const raw = cleanInput(input)
  if (!isAbsolute(raw)) throw new Error('Нужен абсолютный путь внутри разрешённой папки.')
  if (!folders.length) throw new Error('Нет разрешённых папок. Сначала вызови RequestFolder.')
  const path = realTarget(raw)
  const area = owner.primary ? '' : (() => { try { return realpathSync(userArea(owner)) } catch { return '' } })()
  for (const folder of folders) {
    let real: string
    try { real = existsSync(folder) ? realpathSync(folder) : folder } catch { continue }
    if (real !== folder) continue
    if (!owner.primary && (!area || !inside(folder, area))) continue
    if (!inside(path, folder)) continue
    if (protectedPath(path, withChildren)) throw new Error('Этот путь защищён: файлы панели, её юниты или ядро.')
    if (owner.primary && secretPattern.test(path)) {
      throw new Error('Файл похож на пароль или ключ. Работай с ним через Shell: пользователь подтвердит команду.')
    }
    return { path, folder }
  }
  throw new Error('Путь вне разрешённых папок. Разрешённые: ' + folders.join(', ') + '. Другая папка — через RequestFolder.')
}

/* ---------- Операции ---------- */

export function folderList(owner: FolderOwner, folders: string[], input: unknown, depthInput?: number): string {
  const { path } = resolveInFolders(owner, folders, input)
  if (!lstatSync(path).isDirectory()) throw new Error('Это не папка.')
  const depth = Math.min(4, Math.max(1, depthInput ?? 2))
  const lines: string[] = []
  const walk = (dir: string, level: number) => {
    let names: string[]
    try { names = readdirSync(dir).sort() } catch { lines.push(relative(path, dir) + '/ (нет доступа)'); return }
    for (const name of names) {
      if (lines.length >= maxListEntries) return
      const full = join(dir, name)
      const rel = relative(path, full)
      let info
      try { info = lstatSync(full) } catch { continue }
      if (info.isSymbolicLink()) lines.push(rel + ' -> (ссылка)')
      else if (info.isDirectory()) {
        lines.push(rel + '/')
        if (level < depth && !protectedPath(full)) walk(full, level + 1)
      } else lines.push(`${rel} (${info.size} байт)`)
    }
  }
  walk(path, 1)
  if (lines.length >= maxListEntries) lines.push(`… показаны первые ${maxListEntries} записей.`)
  return path + ':\n' + (lines.join('\n') || '(пусто)')
}

function openNoFollow(path: string, flags: number, mode?: number) {
  return openSync(path, flags | constants.O_NOFOLLOW, mode)
}

export function folderRead(owner: FolderOwner, folders: string[], input: unknown, offset = 1, limit = 300): string {
  const { path } = resolveInFolders(owner, folders, input)
  // Конечная ссылка допустима только если ведёт внутрь тех же папок (realTarget её уже раскрыл).
  const fd = openSync(path, constants.O_RDONLY)
  try {
    const info = fstatSync(fd)
    if (!info.isFile()) throw new Error('Это не обычный файл.')
    if (info.size > maxReadBytes) throw new Error('Файл больше 5 МБ.')
    const buffer = Buffer.alloc(info.size)
    let read = 0
    while (read < info.size) {
      const n = readSync(fd, buffer, read, info.size - read, read)
      if (!n) break
      read += n
    }
    const data = buffer.subarray(0, read)
    if (data.subarray(0, 8192).includes(0)) throw new Error('Похоже на двоичный файл, показать текстом нельзя.')
    const all = data.toString('utf8').split('\n')
    const start = Math.max(1, offset)
    const count = Math.min(400, Math.max(1, limit))
    const chunk = all.slice(start - 1, start - 1 + count).map((line, index) => `${start + index}: ${line}`)
    const more = start - 1 + count < all.length ? `\nСледующая строка для чтения: ${start + count}` : ''
    return path + '\n' + chunk.join('\n') + more
  } finally {
    closeSync(fd)
  }
}

function writeFileSafe(owner: FolderOwner, path: string, content: string) {
  const parent = dirname(path)
  if (!existsSync(parent)) {
    mkdirSync(parent, { recursive: true })
    if (owner.primary) chmodSync(parent, 0o755)
  }
  // Родитель мог оказаться ссылкой: проверяем настоящий путь ещё раз.
  if (realpathSync(parent) !== parent) throw new Error('Путь изменился во время записи.')
  const existed = existsSync(path)
  if (existed && !lstatSync(path).isFile()) throw new Error('По этому пути не обычный файл.')
  const fd = openNoFollow(path, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC, 0o644)
  try {
    // Служба панели работает с UMask=0077: без этого nginx и другие службы не прочтут новые файлы.
    if (!existed) fchmodSync(fd, 0o644)
    const data = Buffer.from(content, 'utf8')
    let written = 0
    while (written < data.length) written += writeSync(fd, data, written, data.length - written)
  } finally {
    closeSync(fd)
  }
  return existed
}

export function folderWrite(owner: FolderOwner, folders: string[], input: unknown, content: string): string {
  const { path } = resolveInFolders(owner, folders, input)
  const existed = writeFileSafe(owner, path, content)
  return `${existed ? 'Перезаписан' : 'Создан'} файл ${path} (${Buffer.byteLength(content)} байт).`
}

export function folderEdit(owner: FolderOwner, folders: string[], input: unknown, oldText: string, newText: string, all = false): string {
  const { path } = resolveInFolders(owner, folders, input)
  const info = lstatSync(path)
  if (!info.isFile()) throw new Error('Это не обычный файл.')
  if (info.size > maxReadBytes) throw new Error('Файл больше 5 МБ.')
  const text = readFileSync(path, 'utf8')
  const count = text.split(oldText).length - 1
  if (!count) throw new Error('Фрагмент не найден. Прочитай файл и скопируй фрагмент точно.')
  if (count > 1 && !all) throw new Error(`Фрагмент встречается ${count} раз. Уточни его или передай all: true.`)
  writeFileSafe(owner, path, all ? text.split(oldText).join(newText) : text.replace(oldText, () => newText))
  return `Изменён файл ${path}: замен ${all ? count : 1}.`
}

/**
 * Путь записи в папке без раскрытия последней части: удаляем и переносим саму ссылку,
 * а не то, на что она указывает. Проверяется настоящий путь родителя.
 */
function resolveEntry(owner: FolderOwner, folders: string[], input: unknown): string {
  const raw = resolve(cleanInput(input))
  const name = basename(raw)
  if (!name || name === '.' || name === '..') throw new Error('Неверный путь.')
  const parent = resolveInFolders(owner, folders, dirname(raw))
  const path = join(parent.path, name)
  if (protectedPath(path, true)) throw new Error('Этот путь защищён или содержит файлы панели либо ядра.')
  if (owner.primary && secretPattern.test(path)) {
    throw new Error('Файл похож на пароль или ключ. Работай с ним через Shell: пользователь подтвердит команду.')
  }
  return path
}

export function folderDelete(owner: FolderOwner, folders: string[], input: unknown, recursive = false): string {
  const path = resolveEntry(owner, folders, input)
  const info = lstatSync(path)
  if (info.isDirectory() && !info.isSymbolicLink()) {
    if (recursive) rmSync(path, { recursive: true, force: false })
    else rmdirSync(path)
    return `Удалена папка ${path}${recursive ? ' со всем содержимым' : ''}.`
  }
  unlinkSync(path)
  return `Удалён ${info.isSymbolicLink() ? 'ярлык (ссылка)' : 'файл'} ${path}.`
}

export function folderMove(owner: FolderOwner, folders: string[], fromInput: unknown, toInput: unknown): string {
  const from = resolveEntry(owner, folders, fromInput)
  lstatSync(from)
  const { path: to } = resolveInFolders(owner, folders, toInput, true)
  if (existsSync(to)) throw new Error('Файл или папка назначения уже существует.')
  if (inside(to, from)) throw new Error('Нельзя перенести папку внутрь неё самой.')
  const parent = dirname(to)
  if (!existsSync(parent)) {
    mkdirSync(parent, { recursive: true })
    if (owner.primary) chmodSync(parent, 0o755)
  }
  renameSync(from, to)
  return `Перенесено: ${from} → ${to}.`
}
