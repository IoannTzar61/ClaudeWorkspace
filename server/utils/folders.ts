import { constants, closeSync, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync,
  realpathSync, renameSync, rmdirSync, rmSync, statfsSync, unlinkSync, writeSync, chmodSync, existsSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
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
export function resolveInFolders(owner: FolderOwner, folders: string[], input: unknown, withChildren = false): Resolved {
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

/* ---------- Загрузки и архивы (v0.9.6) ---------- */

/**
 * Файл, который обычная учётка приложила в чат, копируется в её область: <область>/uploads/<8 знаков id чата>/.
 * Эта папка выдаётся чату без отдельного подтверждения: пользователь сам прислал файл, а область и так его.
 * Исходник в /var/lib/claude-workspace/uploads остаётся (из него панель отдаёт файл в чате).
 */
export async function placeUpload(owner: FolderOwner, chatId: string, source: string, name: string): Promise<{ folder: string; path: string }> {
  if (owner.primary) throw new Error('Главной учётке копия не нужна: у неё есть доступ к серверу.')
  if (!/^[a-f0-9-]{36}$/.test(chatId)) throw new Error('Неверный чат.')
  const clean = basename(name)
  if (!clean || clean === '.' || clean === '..' || clean.includes('\0')) throw new Error('Неверное имя файла.')
  const folder = prepareFolder(owner, 'uploads/' + chatId.slice(0, 8))
  const ext = extname(clean)
  const stem = clean.slice(0, clean.length - ext.length) || 'file'
  for (let n = 0; n < 100; n++) {
    const path = join(folder, n ? `${stem}-${n}${ext}` : clean)
    if (existsSync(path) || isLink(path)) continue
    // v0.9.7: асинхронно — копия архива на 2 ГБ больше не останавливает панель для всех пользователей.
    try {
      await copyFile(source, path, constants.COPYFILE_EXCL)
    } catch (error) {
      // Имя успели занять между проверкой и копированием — пробуем следующее.
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      rmSync(path, { force: true })
      throw error
    }
    return { folder, path }
  }
  throw new Error('Слишком много файлов с таким именем.')
}

export function isLink(path: string) {
  try { return lstatSync(path).isSymbolicLink() } catch { return false }
}

// v0.9.6: лимиты подняты — они защищают только диск (zip-бомбы), а не ограничивают обычную работу.
export const maxExtractFiles = Number(process.env.CW_EXTRACT_MAX_FILES) || 100_000
export const maxExtractBytes = 20 * 1024 * 1024 * 1024
const extractTimeoutMs = 280_000
const archiveSuffix = /\.(tar\.gz|tar\.xz|tar\.bz2|tar\.zst|tgz|txz|tbz2?|zip|tar|gz|7z|rar|xz|bz2|lzma|cab|iso|arj|lzh|wim|docx|xlsx|pptx|odt|ods|odp|epub|jar)$/i

/*
 * Распаковка на Python из стандартной библиотеки (zipfile, tarfile, gzip): unzip на сервере может не быть.
 * Всё создаётся только внутри новой пустой папки: «..», абсолютные пути, ссылки, устройства пропускаются,
 * существующие файлы не перезаписываются (open 'xb'). Лимиты числа файлов и общего объёма проверяются
 * до записи по заголовкам и ещё раз по фактически записанным байтам (защита от zip-бомб).
 */
const extractScript = String.raw`
import sys, os, zipfile, tarfile, gzip, stat, unicodedata
src, dest, maxfiles, maxbytes = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
os.umask(0o022)
def fail(m):
    print(m, file=sys.stderr); sys.exit(2)
state = {'files': 0, 'bytes': 0, 'skipped': 0}
def rel(name):
    # macOS пишет имена в разложенной форме Unicode (NFD: «Й» = «И» + U+0306). Модель набирает пути в NFC,
    # и такой путь не находится — приводим к NFC (v0.9.8).
    name = unicodedata.normalize('NFC', name)
    parts = [p for p in name.replace('\\', '/').split('/') if p not in ('', '.')]
    if not parts or any(p == '..' or '\0' in p for p in parts): return None
    return os.path.join(dest, *parts)
def copy(reader, out):
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if os.path.islink(os.path.dirname(out)): fail('link')
    try: w = open(out, 'xb')
    except FileExistsError:
        state['skipped'] += 1; return
    with w:
        while True:
            b = reader.read(1 << 20)
            if not b: break
            state['bytes'] += len(b)
            if state['bytes'] > maxbytes: fail('too-big')
            w.write(b)
    state['files'] += 1
    if state['files'] > maxfiles: fail('too-many')
def zipname(i):
    # Без флага UTF-8 (бит 11) zipfile читает имя как cp437. Архиватор macOS пишет UTF-8 без флага,
    # русские архиваторы под Windows пишут cp866. Восстанавливаем исходные байты и пробуем по порядку.
    if i.flag_bits & 0x800: return i.filename
    try: raw = i.filename.encode('cp437')
    except UnicodeEncodeError: return i.filename
    try: return raw.decode('utf-8')
    except UnicodeDecodeError: pass
    try: return raw.decode('cp866')
    except UnicodeDecodeError: return i.filename
os.mkdir(dest, 0o755)
if zipfile.is_zipfile(src):
    with zipfile.ZipFile(src) as z:
        infos = z.infolist()
        if len(infos) > maxfiles: fail('too-many')
        if sum(i.file_size for i in infos) > maxbytes: fail('too-big')
        for i in infos:
            out = rel(zipname(i))
            if out is None or stat.S_ISLNK(i.external_attr >> 16):
                state['skipped'] += 1; continue
            if i.is_dir(): os.makedirs(out, exist_ok=True); continue
            with z.open(i) as r: copy(r, out)
elif tarfile.is_tarfile(src):
    with tarfile.open(src) as t:
        members = []
        for m in t:
            if len(members) > maxfiles: fail('too-many')
            members.append(m)
        if sum(m.size for m in members if m.isfile()) > maxbytes: fail('too-big')
        for m in members:
            out = rel(m.name)
            if out is None or not (m.isfile() or m.isdir()):
                state['skipped'] += 1; continue
            if m.isdir(): os.makedirs(out, exist_ok=True); continue
            with t.extractfile(m) as r: copy(r, out)
else:
    with open(src, 'rb') as f: magic = f.read(2)
    if magic != b'\x1f\x8b': fail('unsupported')
    name = os.path.basename(src)
    name = name[:-3] if name.lower().endswith('.gz') and len(name) > 3 else name + '.out'
    with gzip.open(src) as r: copy(r, os.path.join(dest, name))
print(state['files'], state['bytes'], state['skipped'])
`

function runExtract(source: string, destination: string, maxBytes: number): Promise<string> {
  return new Promise((done, reject) => {
    execFile('python3', ['-I', '-c', extractScript, source, destination, String(maxExtractFiles), String(maxBytes)],
      { timeout: extractTimeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 * 1024, cwd: '/', env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' } },
      (error, stdout, stderr) => {
        if (!error) return done(String(stdout).trim())
        const code = String(stderr).trim().split('\n').pop() ?? ''
        const reasons: Record<string, string> = {
          'too-many': `в архиве больше ${maxExtractFiles} файлов`,
          'too-big': `распакованный объём больше ${Math.round(maxBytes / 1024 / 1024)} МБ`,
          unsupported: 'формат не поддерживается (можно zip, tar, tar.gz/tgz, tar.xz, tar.bz2, gz, а также docx/xlsx/pptx/odt)',
          link: 'в архиве есть ссылки на папки',
        }
        if (error.killed) return reject(new Error('распаковка заняла больше 280 секунд'))
        const failure = new Error(reasons[code] ?? ('архив повреждён или не читается (' + code.slice(0, 200) + ')'))
        // Неизвестный формат или «битый» для Python архив (зашифрованный zip, zip64, rar внутри .zip) пробуем через 7z.
        if (code === 'unsupported' || !reasons[code]) Object.assign(failure, { fallback: true })
        reject(failure)
      })
  })
}

/** Распаковать архив внутри разрешённых папок в новую папку (по умолчанию рядом с архивом, имя без расширения). */
export async function folderExtract(owner: FolderOwner, folders: string[], input: unknown, toInput?: unknown,
  password?: string): Promise<string> {
  const { path: archive } = resolveInFolders(owner, folders, input)
  if (!lstatSync(archive).isFile()) throw new Error('Это не обычный файл.')
  let target: string
  if (toInput !== undefined && toInput !== '') {
    target = resolveInFolders(owner, folders, toInput, true).path
    if (existsSync(target) || isLink(target)) throw new Error('Папка назначения уже существует: укажите новую.')
  } else {
    const stem = basename(archive).replace(archiveSuffix, '') || 'archive'
    const base = join(dirname(archive), stem === basename(archive) ? stem + '-files' : stem)
    target = base
    for (let n = 1; existsSync(target) || isLink(target); n++) {
      if (n > 50) throw new Error('Не нашлось свободного имени папки: укажите to.')
      target = `${base}-${n}`
    }
    target = resolveInFolders(owner, folders, target, true).path
  }
  const result = await extractArchive(archive, target, password)
  return `Распаковано${result.via} в ${target}: файлов ${result.files}, `
    + `${(result.bytes / 1024 / 1024).toFixed(1)} МБ` + (result.skipped ? `, пропущено записей ${result.skipped} (ссылки, опасные пути, дубликаты)` : '')
    + '.\n' + folderList(owner, folders, target, 2)
}

/**
 * Распаковать архив в новую папку target (её ещё не должно быть). Общая часть FolderExtract и
 * конвейера вложений (v0.9.8, archive-pipeline.ts): лимиты, 1 ГБ запаса на диске, 7-Zip для остальных форматов.
 */
export async function extractArchive(archive: string, target: string, password?: string) {
  if (existsSync(target) || isLink(target)) throw new Error('Папка назначения уже существует: укажите новую.')
  const parent = dirname(target)
  if (!existsSync(parent)) mkdirSync(parent, { recursive: true })
  if (realpathSync(parent) !== parent) throw new Error('Путь изменился во время распаковки.')
  // Оставляем на диске не меньше 1 ГБ свободного места.
  const disk = statfsSync(parent)
  const free = Number(disk.bavail) * Number(disk.bsize) - 1024 * 1024 * 1024
  const limit = Math.min(maxExtractBytes, free)
  if (limit < 1024 * 1024) throw new Error('На диске мало места для распаковки.')
  if (!password) {
    try {
      const [files = 0, bytes = 0, skipped = 0] = (await runExtract(archive, target, limit)).split(/\s+/).map(Number)
      return { files, bytes, skipped, via: '' }
    } catch (error) {
      rmSync(target, { recursive: true, force: true })
      if (!(error as { fallback?: boolean }).fallback) throw error
    }
  }
  // 7z, rar, iso, cab, xz/bz2, зашифрованные архивы — через 7-Zip в песочнице (file-tools.ts).
  const { extractWith7z } = await import('./file-tools')
  const result = await extractWith7z(archive, target, limit, maxExtractFiles, password)
  return { ...result, via: ' (7-Zip)' }
}

/* ---------- Картинки для просмотра моделью (FolderRead) ---------- */

// v0.9.8: heic/heif — model-images.ts переводит их в JPEG перед сжатием.
const imageTypes = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'hif'])

/**
 * Картинка из разрешённой папки для показа модели: путь и тип по содержимому, иначе undefined.
 * v0.9.7: размер не ограничен — модели уходит уменьшенная копия (model-images.ts).
 */
export function folderImage(owner: FolderOwner, folders: string[], input: unknown): { path: string; mime: string } | undefined {
  const { path } = resolveInFolders(owner, folders, input)
  if (!imageTypes.has(extname(path).slice(1).toLowerCase())) return undefined
  const info = lstatSync(path)
  if (!info.isFile()) throw new Error('Это не обычный файл.')
  const fd = openSync(path, 'r')
  const head = Buffer.alloc(12)
  try { readSync(fd, head, 0, 12, 0) } finally { closeSync(fd) }
  const mime = head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'image/png'
    : head[0] === 0xff && head[1] === 0xd8 ? 'image/jpeg'
      : head.subarray(0, 4).toString('latin1') === 'GIF8' ? 'image/gif'
        : head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp'
          : head.subarray(0, 2).toString('latin1') === 'BM' ? 'image/bmp'
            : /^(II\*\0|MM\0\*)$/.test(head.subarray(0, 4).toString('latin1')) ? 'image/tiff'
              : head.subarray(4, 8).toString('latin1') === 'ftyp' ? 'image/heic' : ''
  if (!mime) throw new Error('Содержимое не похоже на png, jpg, gif, webp, bmp, tif или heic.')
  return { path, mime }
}

/* ---------- Упаковка в архив для скачивания (FolderPack) ---------- */

const packScript = String.raw`
import sys, os, re, json, zipfile, tarfile
out, fmt, maxfiles, maxbytes, skip_re, protected = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5], json.loads(sys.argv[6])
sources = sys.argv[7:]
os.umask(0o022)
secret = re.compile(skip_re, re.I) if skip_re else None
state = {'files': 0, 'bytes': 0, 'skipped': 0}
def fail(m):
    print(m, file=sys.stderr); sys.exit(2)
def bad(p):
    if secret and secret.search(p): return True
    return any(p == r or p.startswith(r.rstrip('/') + '/') for r in protected)
items = []
for src in sources:
    base = os.path.dirname(src.rstrip('/'))
    if os.path.islink(src) or bad(src): state['skipped'] += 1; continue
    if os.path.isfile(src): items.append((src, os.path.relpath(src, base))); continue
    for root, dirs, files in os.walk(src, followlinks=False):
        keep = []
        for d in dirs:
            full = os.path.join(root, d)
            if os.path.islink(full) or bad(full): state['skipped'] += 1
            else: keep.append(d)
        dirs[:] = keep
        for f in files:
            full = os.path.join(root, f)
            if full == out or os.path.islink(full) or not os.path.isfile(full) or bad(full):
                state['skipped'] += 1; continue
            items.append((full, os.path.relpath(full, base)))
            if len(items) > maxfiles: fail('too-many')
for full, _ in items:
    state['bytes'] += os.lstat(full).st_size
if state['bytes'] > maxbytes: fail('too-big')
fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644)
with os.fdopen(fd, 'wb') as f:
    if fmt == 'zip':
        with zipfile.ZipFile(f, 'w', zipfile.ZIP_DEFLATED, allowZip64=True, compresslevel=6) as z:
            for full, arc in items:
                try: z.write(full, arc); state['files'] += 1
                except OSError: state['skipped'] += 1
    else:
        with tarfile.open(fileobj=f, mode='w:gz', compresslevel=6) as t:
            for full, arc in items:
                try: t.add(full, arc, recursive=False); state['files'] += 1
                except OSError: state['skipped'] += 1
print(state['files'], state['bytes'], state['skipped'])
`

/**
 * Упаковать файлы и папки из разрешённых в zip или tar.gz (тоже внутри разрешённых), например чтобы отдать
 * пользователю. Ссылки не включаются; у главной учётки пропускаются файлы с ключами и защищённые пути.
 */
export async function folderPack(owner: FolderOwner, folders: string[], inputs: unknown[], toInput: unknown): Promise<string> {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > 50) throw new Error('Укажи от 1 до 50 путей.')
  const sources = inputs.map(input => resolveEntry(owner, folders, input))
  for (const source of sources) lstatSync(source)
  const raw = cleanInput(toInput)
  const format = /\.(tar\.gz|tgz)$/i.test(raw) ? 'tgz' : /\.zip$/i.test(raw) ? 'zip' : ''
  if (!format) throw new Error('Имя архива должно кончаться на .zip, .tar.gz или .tgz.')
  const { path: target } = resolveInFolders(owner, folders, raw, true)
  if (existsSync(target) || isLink(target)) throw new Error('Такой файл уже есть: укажи другое имя.')
  const parent = dirname(target)
  if (!existsSync(parent)) mkdirSync(parent, { recursive: true })
  if (realpathSync(parent) !== parent) throw new Error('Путь изменился во время упаковки.')
  const disk = statfsSync(parent)
  const limit = Math.min(maxExtractBytes, Number(disk.bavail) * Number(disk.bsize) - 1024 * 1024 * 1024)
  if (limit < 1024 * 1024) throw new Error('На диске мало места для архива.')
  const skip = owner.primary ? secretPattern.source : ''
  const protectedList = owner.primary ? JSON.stringify(protectedRoots) : '[]'
  const output = await new Promise<string>((done, reject) => {
    execFile('python3', ['-I', '-c', packScript, target, format, String(maxExtractFiles), String(limit), skip, protectedList, ...sources],
      { timeout: extractTimeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 * 1024, cwd: '/', env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' } },
      (error, stdout, stderr) => {
        if (!error) return done(String(stdout).trim())
        const code = String(stderr).trim().split('\n').pop() ?? ''
        rmSync(target, { force: true })
        if (error.killed) return reject(new Error('упаковка заняла больше 280 секунд'))
        reject(new Error(code === 'too-many' ? `больше ${maxExtractFiles} файлов`
          : code === 'too-big' ? `объём больше ${Math.round(limit / 1024 / 1024)} МБ` : 'не удалось упаковать (' + code.slice(0, 200) + ')'))
      })
  })
  const [files, bytes, skipped] = output.split(/\s+/).map(Number)
  const size = lstatSync(target).size
  return `Создан архив ${target}: файлов ${files}, исходно ${((bytes ?? 0) / 1024 / 1024).toFixed(1)} МБ, `
    + `архив ${(size / 1024 / 1024).toFixed(1)} МБ` + (skipped ? `, пропущено ${skipped} (ссылки, ключи, защищённые пути)` : '')
    + '. Отдать пользователю — FolderShare.'
}
