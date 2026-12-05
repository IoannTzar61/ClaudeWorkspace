import { randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Stats,
} from 'node:fs'
import { dirname, join } from 'node:path'

const sourceRoot = '/opt/claude-workspace/project-base'
const stateRoot = '/var/lib/claude-workspace'
const draftRoot = join(stateRoot, 'project-draft')
const sourceDirectories = new Set(['app', 'server', 'shared', 'docs', 'deploy', 'scripts', 'test', 'tests'])
const sourceFiles = new Set(['README.md', 'CLAUDE.md', 'nuxt.config.ts', 'tsconfig.json', 'package.json', 'package-lock.json'])
const editableDirectories = new Set(['app', 'server', 'shared', 'docs', 'test', 'tests'])
const editableFiles = new Set(['README.md', 'CLAUDE.md', 'nuxt.config.ts'])
const ignoredDirectories = new Set(['node_modules', 'dist', 'build', 'vendor', 'coverage', 'backups', 'logs', 'storage', 'uploads'])
const fileSuffix = /\.(?:tsx?|[cm]?js|vue|css|scss|md|json|ya?ml|html|txt|svg|sql|sh|service)$/i
const segmentName = /^[A-Za-z0-9_\[\]-][A-Za-z0-9_.\[\]-]{0,69}$/
const sensitiveName = /(?:^|[-_.\[\]])(?:env(?:ironment)?|secrets?|credentials?|private|tokens?|passwords?|ssh|history|transcripts?)(?=$|[-_.\[\]])/i
const secretValue = /-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-ant-(?:api|oat)\d\d-[\w-]{25,}|gh[pousr]_[A-Za-z0-9_]{24,}/
const maxFileBytes = 1024 * 1024
const maxWriteBytes = 256 * 1024
const maxProjectBytes = 12 * 1024 * 1024
const maxFiles = 400
const maxEntries = 1600
const maxDisplayedCharacters = 16_000
const maxPathDepth = 12
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

class ProjectFilesError extends Error {}

function reject(message: string): never {
  throw new ProjectFilesError(message)
}

function projectOperation<T>(operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    if (error instanceof ProjectFilesError) throw error
    throw new ProjectFilesError('Не удалось выполнить операцию с черновиком проекта.')
  }
}

function safeSegment(segment: string): boolean {
  return segmentName.test(segment) && !ignoredDirectories.has(segment.toLowerCase()) && !sensitiveName.test(segment)
}

function acceptedPath(parts: string[], writing = false): boolean {
  // The explicitly reviewed password-hash generator is code, not a credential store.
  if (!writing && parts.join('/') === 'scripts/hash-password.mjs') return true
  if (!parts.length || parts.length > maxPathDepth || parts.join('/').length > 240
    || !parts.every(safeSegment)) return false
  if (parts.length === 1) return (writing ? editableFiles : sourceFiles).has(parts[0]!)
  const roots = writing ? editableDirectories : sourceDirectories
  return roots.has(parts[0]!)
    && Boolean(fileSuffix.test(parts[parts.length - 1]!))
}

function pathParts(path: string, writing = false): string[] {
  const parts = typeof path === 'string' ? path.split('/') : []
  if (!acceptedPath(parts, writing)) reject('Укажите разрешённый относительный путь к файлу проекта.')
  return parts
}

function assertDirectory(entry: Stats | undefined, uid: number, privateDirectory: boolean) {
  if (!entry?.isDirectory() || entry.uid !== uid || (entry.mode & (privateDirectory ? 0o077 : 0o022))) {
    reject('Каталог проекта недоступен.')
  }
}

function assertRegularFile(entry: Stats, uid: number, privateFile: boolean) {
  if (!entry.isFile() || entry.uid !== uid || entry.nlink !== 1 || entry.size > maxFileBytes
    || (entry.mode & (privateFile ? 0o077 : 0o022))) reject('Допускаются только обычные текстовые файлы проекта.')
}

function readText(path: string, uid: number, privateFile: boolean): string {
  const initial = lstatSync(path)
  assertRegularFile(initial, uid, privateFile)
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  let bytes: Buffer
  try {
    const opened = fstatSync(fd)
    assertRegularFile(opened, uid, privateFile)
    if (opened.dev !== initial.dev || opened.ino !== initial.ino) reject('Файл проекта изменился. Повторите операцию.')
    bytes = Buffer.alloc(opened.size + 1)
    let length = 0
    while (length < bytes.length) {
      const read = readSync(fd, bytes, length, bytes.length - length, null)
      if (!read) break
      length += read
    }
    if (length !== opened.size) reject('Файл проекта изменился. Повторите операцию.')
    bytes = bytes.subarray(0, length)
  } finally {
    closeSync(fd)
  }
  const text = utf8.decode(bytes)
  if (text.includes('\0') || secretValue.test(text)) reject('Файл недоступен для чтения в черновике.')
  return text
}

type ProjectEntry = { path: string; size: number }

function inventory(root: string, uid: number, privateFiles: boolean): ProjectEntry[] {
  const files: ProjectEntry[] = []
  let entries = 0
  let bytes = 0
  function visit(directory: string, parents: string[]) {
    assertDirectory(lstatSync(directory), uid, privateFiles)
    for (const name of readdirSync(directory)) {
      if (++entries > maxEntries) reject('Превышен размер дерева файлов проекта.')
      const parts = [...parents, name]
      if (parts.length > maxPathDepth) continue
      const admissibleDirectory = safeSegment(name) && (parents.length > 0 || sourceDirectories.has(name))
      const admissibleFile = acceptedPath(parts)
      if (!admissibleDirectory && !admissibleFile) continue
      const path = join(directory, name)
      const info = lstatSync(path)
      if (info.isDirectory() && admissibleDirectory) {
        visit(path, parts)
      } else if (info.isFile() && admissibleFile) {
        assertRegularFile(info, uid, privateFiles)
        bytes += info.size
        files.push({ path: parts.join('/'), size: info.size })
        if (files.length > maxFiles || bytes > maxProjectBytes) reject('Превышен размер черновика проекта.')
      }
    }
  }
  visit(root, [])
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

function projectDraft(): { uid: number; root: string } {
  const uid = process.getuid?.()
  // uid 0 (root) — допустимое значение, поэтому проверяем именно undefined.
  if (uid === undefined || process.platform !== 'linux' || process.env.STATE_DIRECTORY !== stateRoot) {
    reject('Работа с проектом доступна только в изолированной службе Claude Workspace.')
  }
  // systemd may present StateDirectory through its service-private mount.
  assertDirectory(statSync(stateRoot), uid, true)
  const existing = lstatSync(draftRoot, { throwIfNoEntry: false })
  if (existing) {
    assertDirectory(existing, uid, true)
    return { uid, root: draftRoot }
  }

  if (realpathSync(sourceRoot) !== sourceRoot) reject('Исходники проекта недоступны.')
  const files = inventory(sourceRoot, 0, false)
  if (!files.some(file => file.path === 'app/app.vue') || !files.some(file => file.path === 'package.json')) {
    reject('Исходники проекта недоступны.')
  }
  const temporary = mkdtempSync(join(stateRoot, '.project-draft-'))
  try {
    for (const file of files) {
      const target = join(temporary, ...file.path.split('/'))
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
      writeFileSync(target, readText(join(sourceRoot, ...file.path.split('/')), 0, false), { flag: 'wx', mode: 0o600 })
    }
    try {
      renameSync(temporary, draftRoot)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error
      // Another process finished a complete draft while this one was copying.
      assertDirectory(lstatSync(draftRoot), uid, true)
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
  return { uid, root: draftRoot }
}

function targetFile(root: string, uid: number, parts: string[], createParents = false): string {
  let directory = root
  for (const part of parts.slice(0, -1)) {
    directory = join(directory, part)
    let current = lstatSync(directory, { throwIfNoEntry: false })
    if (!current && createParents) {
      mkdirSync(directory, { mode: 0o700 })
      current = lstatSync(directory)
    }
    assertDirectory(current, uid, true)
  }
  return join(directory, parts[parts.length - 1]!)
}

function segmentMatches(glob: string, text: string): boolean {
  let patternIndex = 0
  let textIndex = 0
  let lastStar = -1
  let resumeIndex = 0
  while (textIndex < text.length) {
    if (glob[patternIndex] === '*') {
      lastStar = patternIndex++
      resumeIndex = textIndex
    } else if (glob[patternIndex] === '?' || glob[patternIndex] === text[textIndex]) {
      patternIndex++
      textIndex++
    } else if (lastStar !== -1) {
      patternIndex = lastStar + 1
      textIndex = ++resumeIndex
    } else {
      return false
    }
  }
  return /^\**$/.test(glob.slice(patternIndex))
}

function globFilter(pattern = '**'): (path: string) => boolean {
  if (typeof pattern !== 'string' || !pattern || pattern.length > 240) reject('Некорректная маска файлов.')
  const components = pattern.split('/')
  if (components.length > maxPathDepth || components.some(part => !/^[A-Za-z0-9_\[\]*?-][A-Za-z0-9_.\[\]*?-]{0,69}$/.test(part))) {
    reject('Маска должна быть относительной. Допускаются символы *, ? и **.')
  }
  return (path) => {
    const segments = path.split('/')
    let positions = [0]
    for (const component of components) {
      if (!positions.length) return false
      positions = component === '**'
        ? Array.from({ length: segments.length - positions[0]! + 1 }, (_, index) => positions[0]! + index)
        : positions.filter(index => index < segments.length && segmentMatches(component, segments[index]!))
          .map(index => index + 1)
    }
    return positions.includes(segments.length)
  }
}

function displayLine(line: string): string {
  return line.length > 1000 ? line.slice(0, 1000) + ' …' : line
}

export function readProjectFile(path: string, offset = 1, limit = 200): string {
  return projectOperation(() => {
    const parts = pathParts(path)
    if (!Number.isSafeInteger(offset) || offset < 1 || offset > maxFileBytes
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 300) {
      reject('Укажите начальную строку и число строк от 1 до 300.')
    }
    const { uid, root } = projectDraft()
    const lines = readText(targetFile(root, uid, parts), uid, true).split(/\r?\n/)
    if (offset > lines.length) return 'Указанная строка находится за концом файла.'
    const result = [path]
    let length = path.length
    let index = offset - 1
    for (; index < lines.length && index < offset + limit - 1; index++) {
      const line = String(index + 1) + ': ' + displayLine(lines[index]!)
      if (length + line.length + 1 > maxDisplayedCharacters) break
      result.push(line)
      length += line.length + 1
    }
    if (index < lines.length) result.push('Следующая строка для чтения: ' + String(index + 1))
    return result.join('\n')
  })
}

export function globProjectFiles(pattern?: string): string {
  return projectOperation(() => {
    const matches = globFilter(pattern)
    const { uid, root } = projectDraft()
    const paths = inventory(root, uid, true).map(entry => entry.path).filter(matches)
    const result = paths.slice(0, 150)
    if (paths.length > result.length) result.push('Уточните маску для остальных файлов.')
    return result.join('\n') || 'Файлы не найдены.'
  })
}

export function grepProjectFiles(query: string, pattern?: string): string {
  return projectOperation(() => {
    if (typeof query !== 'string' || !query || query.length > 256 || /[\0\r\n]/.test(query)) {
      reject('Введите текст для поиска длиной до 256 символов.')
    }
    const matches = globFilter(pattern)
    const { uid, root } = projectDraft()
    const result: string[] = []
    let length = 0
    for (const file of inventory(root, uid, true)) {
      if (!matches(file.path)) continue
      const lines = readText(targetFile(root, uid, file.path.split('/')), uid, true).split(/\r?\n/)
      for (let index = 0; index < lines.length; index++) {
        const line = lines[index]!
        const position = line.indexOf(query)
        if (position === -1) continue
        const start = Math.max(0, position - 180)
        const excerpt = (start ? '…' : '') + displayLine(line.slice(start))
        const match = file.path + ':' + String(index + 1) + ': ' + excerpt
        if (result.length >= 100 || length + match.length + 1 > maxDisplayedCharacters) {
          return [...result, 'Уточните поиск для остальных совпадений.'].join('\n')
        }
        result.push(match)
        length += match.length + 1
      }
    }
    return result.join('\n') || 'Совпадений нет.'
  })
}

function saveText(root: string, uid: number, parts: string[], content: string): string {
  const size = Buffer.byteLength(content)
  if (size > maxWriteBytes || /[\0\p{Cs}]/u.test(content) || secretValue.test(content)) {
    reject('Допускается текст без секретов объёмом до 256 КиБ.')
  }

  const path = parts.join('/')
  const files = inventory(root, uid, true)
  const current = files.find(file => file.path === path)
  const bytes = files.reduce((total, file) => total + file.size, 0)
  if ((!current && files.length >= maxFiles) || bytes - (current?.size ?? 0) + size > maxProjectBytes) {
    reject('Превышен размер черновика проекта.')
  }

  const target = targetFile(root, uid, parts, true)
  const existing = lstatSync(target, { throwIfNoEntry: false })
  if (existing) assertRegularFile(existing, uid, true)
  const temporary = join(dirname(target), '.project-write-' + randomUUID())
  const fd = openSync(temporary, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, content, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, target)
  } finally {
    rmSync(temporary, { force: true })
  }
  return 'Сохранено в черновике: ' + path
}

export function writeProjectFile(path: string, content: string): string {
  return projectOperation(() => {
    const parts = pathParts(path, true)
    if (typeof content !== 'string') reject('Ожидается текстовое содержимое файла.')
    const { uid, root } = projectDraft()
    return saveText(root, uid, parts, content)
  })
}

export function editProjectFile(path: string, oldText: string, newText: string): string {
  return projectOperation(() => {
    const parts = pathParts(path, true)
    if (typeof oldText !== 'string' || !oldText || typeof newText !== 'string'
      || Buffer.byteLength(oldText) > maxWriteBytes || Buffer.byteLength(newText) > maxWriteBytes) {
      reject('Укажите непустой исходный фрагмент и текст замены.')
    }
    const { uid, root } = projectDraft()
    const text = readText(targetFile(root, uid, parts), uid, true)
    const index = text.indexOf(oldText)
    if (index === -1) reject('Исходный фрагмент не найден. Прочитайте актуальный файл.')
    if (text.indexOf(oldText, index + 1) !== -1) reject('Фрагмент встречается несколько раз. Уточните исходный текст.')
    return saveText(root, uid, parts, text.slice(0, index) + newText + text.slice(index + oldText.length))
  })
}
