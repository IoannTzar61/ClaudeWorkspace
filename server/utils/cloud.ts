import { execFile } from 'node:child_process'
import { access, constants, mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { createError, type H3Event } from 'h3'
import { getDatabase } from './database'
// Файл из облака читается в память целиком, поэтому здесь прежний лимит 25 МБ (загрузка в чат — до 2 ГБ потоком).
const maxUploadBytes = 25 * 1024 * 1024
import { requireUser, type SessionUser } from './auth'

/** Облако — только главной учётке: в нём личные файлы и ключи доступа. */
export function requireCloudUser(event: H3Event): SessionUser {
  const session = requireUser(event)
  if (!session.user.primary) throw createError({ statusCode: 403, message: 'Облачные диски доступны только главной учётной записи.' })
  return session
}

/**
 * Облачные диски через rclone (Яндекс.Диск, Google Drive, WebDAV, Mail.ru Облако, Dropbox и др.).
 *
 * Безопасность:
 * - rclone запускается только через execFile, без оболочки; аргументы — отдельными элементами.
 * - имя диска — только [A-Za-z0-9_-] и только из списка настроенных; путь не может начинаться с «-»,
 *   содержать «..», управляющие символы или «:» (иначе можно указать другой диск или локальный путь).
 * - конфиг rclone с ключами лежит в каталоге состояния панели с правами 0600, браузер его не видит.
 * - доступ к облаку — только у главной учётной записи (проверка в API, requireCloudUser).
 */
const run = promisify(execFile)
const stateRoot = process.env.STATE_DIRECTORY?.split(':')[0] || '/var/lib/claude-workspace'
export const cloudRoot = join(stateRoot, 'cloud')
const configPath = join(cloudRoot, 'rclone.conf')
const tempRoot = join(cloudRoot, 'tmp')
const binaryCandidates = [process.env.WORKSPACE_RCLONE || '', '/opt/claude-workspace/rclone/rclone', '/usr/local/bin/rclone', '/usr/bin/rclone']
  .filter(Boolean)
const remotePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/
const timeoutMs = 120_000

export type CloudEntry = { name: string; path: string; dir: boolean; size: number; modified: string | null; mime: string | null }
export type CloudRemote = { name: string; type: string }
export type CloudStatus = { installed: boolean; version: string | null; remotes: CloudRemote[] }
/** Типы дисков, которые можно добавить из панели. */
export const remoteKinds = ['yandex-webdav', 'google-drive', 'yandex-oauth', 'webdav', 'mailru'] as const
export type RemoteKind = typeof remoteKinds[number]

let binaryCache: string | null | undefined

/** Путь к rclone или null (нужен cloud-oauth.ts). */
export function rcloneBinary(): Promise<string | null> {
  return binary()
}

async function binary(): Promise<string | null> {
  if (binaryCache !== undefined) return binaryCache
  for (const candidate of binaryCandidates) {
    try {
      await access(candidate, constants.X_OK)
      binaryCache = candidate
      return candidate
    } catch { /* следующий */ }
  }
  binaryCache = null
  return null
}

async function rclone(args: string[], options: { maxBuffer?: number; encoding?: 'buffer' } = {}) {
  const bin = await binary()
  if (!bin) throw createError({ statusCode: 503, message: 'rclone не установлен на сервере. Облачные диски недоступны.' })
  await mkdir(cloudRoot, { recursive: true, mode: 0o700 })
  try {
    return await run(bin, ['--config', configPath, ...args], {
      timeout: timeoutMs,
      maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
      encoding: options.encoding ?? 'utf8',
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: cloudRoot, RCLONE_CONFIG: configPath },
    } as Parameters<typeof execFile>[2]) as unknown as { stdout: string | Buffer; stderr: string | Buffer }
  } catch (error) {
    const raw = error as { stderr?: string | Buffer; code?: string | number; killed?: boolean }
    if (raw.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw createError({ statusCode: 413, message: 'Файл слишком большой.' })
    if (raw.killed) throw createError({ statusCode: 504, message: 'Облако не ответило за 2 минуты.' })
    const detail = String(raw.stderr ?? '').split('\n').map(line => line.replace(/^.*?(ERROR|NOTICE|CRITICAL)\s*:\s*/, '')).find(line => line.trim()) ?? ''
    throw createError({ statusCode: 502, message: 'Ошибка облака: ' + (detail.slice(0, 300) || 'rclone завершился с ошибкой.') })
  }
}

export async function cloudStatus(): Promise<CloudStatus> {
  const bin = await binary()
  if (!bin) return { installed: false, version: null, remotes: [] }
  const [{ stdout: versionText }, remotes] = await Promise.all([rclone(['version']), listRemotes()])
  return { installed: true, version: String(versionText).split('\n')[0]?.replace(/^rclone\s+/, '') || null, remotes }
}

async function listRemotes(): Promise<CloudRemote[]> {
  try {
    await access(configPath, constants.R_OK)
  } catch { return [] }
  const { stdout } = await rclone(['config', 'dump'])
  const parsed = JSON.parse(String(stdout) || '{}') as Record<string, { type?: string }>
  return Object.entries(parsed)
    .filter(([name]) => remotePattern.test(name))
    .map(([name, value]) => ({ name, type: String(value.type ?? '') }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

async function requireRemote(input: unknown): Promise<string> {
  const name = typeof input === 'string' ? input : ''
  if (!remotePattern.test(name) || !(await listRemotes()).some(remote => remote.name === name)) {
    throw createError({ statusCode: 404, message: 'Облачный диск не найден.' })
  }
  return name
}

/** Путь внутри диска: без «..», «:», управляющих символов и ведущего «-». Возвращает без ведущего «/». */
export function cleanCloudPath(input: unknown): string {
  const raw = typeof input === 'string' ? input : ''
  // eslint-disable-next-line no-control-regex
  if (raw.length > 1024 || /[\u0000-\u001f\u007f:\\]/.test(raw)) throw createError({ statusCode: 400, message: 'Недопустимый путь.' })
  const parts = raw.split('/').filter(part => part && part !== '.')
  if (parts.some(part => part === '..' || part.startsWith('-'))) throw createError({ statusCode: 400, message: 'Недопустимый путь.' })
  return parts.join('/')
}

function target(remote: string, path: string) {
  return `${remote}:${path}`
}

export async function listFolder(remoteInput: unknown, pathInput: unknown): Promise<{ remote: string; path: string; entries: CloudEntry[] }> {
  const remote = await requireRemote(remoteInput)
  const path = cleanCloudPath(pathInput)
  const { stdout } = await rclone(['lsjson', '--max-depth', '1', '--', target(remote, path)], { maxBuffer: 16 * 1024 * 1024 })
  const items = JSON.parse(String(stdout) || '[]') as Array<{ Name: string; Path: string; IsDir: boolean; Size: number; ModTime?: string; MimeType?: string }>
  const entries = items.slice(0, 2000).map(item => ({
    name: item.Name,
    path: path ? `${path}/${item.Name}` : item.Name,
    dir: item.IsDir,
    size: item.IsDir ? 0 : Math.max(0, item.Size),
    modified: item.ModTime ?? null,
    mime: item.MimeType ?? null,
  })).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'ru'))
  return { remote, path, entries }
}

/** Скачивает файл из облака в память (до 25 МБ) — дальше он становится обычным вложением. */
export async function downloadFile(remoteInput: unknown, pathInput: unknown): Promise<{ name: string; data: Buffer }> {
  const remote = await requireRemote(remoteInput)
  const path = cleanCloudPath(pathInput)
  if (!path) throw createError({ statusCode: 400, message: 'Выберите файл.' })
  const { stdout: info } = await rclone(['lsjson', '--stat', '--', target(remote, path)])
  const meta = JSON.parse(String(info) || '{}') as { IsDir?: boolean; Size?: number; Name?: string }
  if (meta.IsDir) throw createError({ statusCode: 400, message: 'Это папка, а не файл.' })
  if ((meta.Size ?? 0) > maxUploadBytes) throw createError({ statusCode: 413, message: 'Файл больше 25 МБ.' })
  const { stdout } = await rclone(['cat', '--', target(remote, path)], { maxBuffer: maxUploadBytes + 1, encoding: 'buffer' })
  return { name: meta.Name || path.split('/').pop() || 'file', data: stdout as Buffer }
}

/** Копирует файл с сервера в папку облака. Имя файла — уже проверенное safeFileName. */
export async function uploadFile(remoteInput: unknown, folderInput: unknown, localPath: string, name: string): Promise<string> {
  const remote = await requireRemote(remoteInput)
  const folder = cleanCloudPath(folderInput)
  const fileName = cleanCloudPath(name)
  if (!fileName || fileName.includes('/')) throw createError({ statusCode: 400, message: 'Недопустимое имя файла.' })
  const destination = folder ? `${folder}/${fileName}` : fileName
  await rclone(['copyto', '--', localPath, target(remote, destination)])
  return destination
}

/** Резервная копия базы панели: снимок через VACUUM INTO, затем копия в облако. */
export async function backupDatabase(remoteInput: unknown, folderInput: unknown): Promise<{ path: string; size: number }> {
  const remote = await requireRemote(remoteInput)
  const folder = cleanCloudPath(folderInput || 'claude-workspace-backup')
  await mkdir(tempRoot, { recursive: true, mode: 0o700 })
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
  const name = `workspace-${stamp}.sqlite`
  const snapshot = join(tempRoot, name)
  try {
    getDatabase().prepare('VACUUM INTO ?').run(snapshot)
    // Сессии входа в копии не нужны: по ним можно было бы войти, если копия утечёт.
    const copy = new DatabaseSync(snapshot)
    try {
      copy.exec('DELETE FROM auth_sessions; DELETE FROM run_drafts; VACUUM;')
    } finally {
      copy.close()
    }
    const { size } = await stat(snapshot)
    const destination = `${folder}/${name}`
    await rclone(['copyto', '--', snapshot, target(remote, destination)])
    return { path: destination, size }
  } finally {
    await rm(snapshot, { force: true })
  }
}

/** Добавить диск. Значения идут отдельными аргументами key=value; пароли rclone шифрует сам (--obscure). */
export async function addRemote(input: unknown): Promise<CloudRemote> {
  const record = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const name = typeof record.name === 'string' ? record.name.trim() : ''
  if (!remotePattern.test(name)) throw createError({ statusCode: 400, message: 'Имя диска: латиница, цифры, «-» и «_», до 32 символов.' })
  if ((await listRemotes()).some(remote => remote.name === name)) throw createError({ statusCode: 409, message: 'Диск с таким именем уже есть.' })
  const kind = record.kind as RemoteKind
  const field = (key: string, label: string, max = 4096) => {
    const value = typeof record[key] === 'string' ? (record[key] as string).trim() : ''
    // eslint-disable-next-line no-control-regex
    if (!value || value.length > max || /[\u0000-\u001f]/.test(value)) throw createError({ statusCode: 400, message: `Заполните поле «${label}».` })
    return value
  }
  let type: string
  let params: string[]
  switch (kind) {
    case 'yandex-webdav':
      type = 'webdav'
      params = ['url=https://webdav.yandex.ru', 'vendor=other', 'user=' + field('user', 'Логин Яндекса', 200), 'pass=' + field('pass', 'Пароль приложения', 200)]
      break
    case 'mailru':
      type = 'mailru'
      params = ['user=' + field('user', 'Почта Mail.ru', 200), 'pass=' + field('pass', 'Пароль приложения', 200)]
      break
    case 'webdav': {
      const url = field('url', 'Адрес WebDAV', 500)
      if (!/^https:\/\//i.test(url)) throw createError({ statusCode: 400, message: 'Адрес WebDAV должен начинаться с https://' })
      type = 'webdav'
      params = ['url=' + url, 'vendor=other', 'user=' + field('user', 'Логин', 200), 'pass=' + field('pass', 'Пароль', 200)]
      break
    }
    case 'google-drive':
    case 'yandex-oauth': {
      // Токен получают на своём компьютере: rclone authorize "drive" (или "yandex") — и вставляют JSON.
      const token = field('token', 'Токен', 8192)
      try {
        const parsed = JSON.parse(token) as { access_token?: unknown }
        if (typeof parsed.access_token !== 'string') throw new Error('no token')
      } catch {
        throw createError({ statusCode: 400, message: 'Токен должен быть JSON из команды rclone authorize, вида {"access_token":…}.' })
      }
      type = kind === 'google-drive' ? 'drive' : 'yandex'
      params = ['token=' + token, ...(kind === 'google-drive' ? ['scope=drive'] : [])]
      break
    }
    default:
      throw createError({ statusCode: 400, message: 'Неизвестный тип диска.' })
  }
  await rclone(['config', 'create', '--non-interactive', '--obscure', '--', name, type, ...params])
  return { name, type }
}

export async function removeRemote(remoteInput: unknown) {
  const remote = await requireRemote(remoteInput)
  await rclone(['config', 'delete', '--', remote])
}

/** Проверка связи: размер и свободное место, если облако их сообщает. */
export async function remoteAbout(remoteInput: unknown): Promise<{ total: number | null; used: number | null; free: number | null }> {
  const remote = await requireRemote(remoteInput)
  try {
    const { stdout } = await rclone(['about', '--json', '--', remote + ':'])
    const parsed = JSON.parse(String(stdout)) as { total?: number; used?: number; free?: number }
    return { total: parsed.total ?? null, used: parsed.used ?? null, free: parsed.free ?? null }
  } catch (error) {
    // Не все облака поддерживают about — тогда проверяем просто чтение корня.
    if ((error as { statusCode?: number }).statusCode === 502) {
      await rclone(['lsjson', '--max-depth', '1', '--', remote + ':'])
      return { total: null, used: null, free: null }
    }
    throw error
  }
}
