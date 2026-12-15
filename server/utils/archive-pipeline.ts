import { availableParallelism } from 'node:os'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative } from 'node:path'
import { extractArchive, foldersRoot, isLink, prepareFolder, type FolderOwner } from './folders'
import { contactSheet, heicToJpeg, isHeicName, isImageName, maxSheetImages, prepareModelImage } from './model-images'

/**
 * v0.9.8: конвейер архивов. Архив, приложенный к сообщению, сервер сам, без модели:
 *  1) распаковывает в служебную папку вложения <область учётки>/.cw-prepared/<чат>/<вложение>/files
 *     (мусор macOS и Windows — __MACOSX, ._*, .DS_Store, Thumbs.db — отбрасывает);
 *  2) переводит HEIC в JPEG (heif-convert в песочнице) и заранее готовит копии фото для модели (1568 px, без EXIF);
 *  3) собирает обзорные листы по 48 фото, достаёт текст из документов, небольшие PDF прикладывает как есть;
 *  4) отдаёт модели опись и листы. Нужные страницы Claude открывает сам — они уже сжаты и лежат в кэше.
 *
 * Папка удаляется вместе с вложением: через 30 дней или при удалении чата (removePrepared*).
 * Она в области учётки, а не в /var/lib/claude-workspace: туда инструменты Folder* не ходят (защищённый путь).
 */

export const preparedDirName = '.cw-prepared'
const idPattern = /^[a-f0-9-]{36}$/
const archivePattern = /\.(zip|7z|rar|tar|tgz|txz|tbz2?|tar\.gz|tar\.xz|tar\.bz2|tar\.zst)$/i
const junkNames = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.spotlight-v100', '.trashes', '.fseventsd'])
const textExtensions = new Set(['txt', 'md', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'log', 'yaml', 'yml', 'ini'])
const officeExtensions = new Set(['doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp'])
const nestedArchive = /\.(zip|7z|rar|tar|tgz|gz|xz|bz2)$/i

const maxSheets = 8
const maxInventoryLines = 400
const maxPdfInline = 5
const maxPdfBytes = 15 * 1024 * 1024
const maxOfficeDocs = 10
const maxTextFileBytes = 200 * 1024
const maxTextChars = 60_000
const maxDocChars = 20_000

type Block =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'document'; title?: string; source: { type: 'base64'; media_type: 'application/pdf'; data: string } }

type EntryKind = 'image' | 'heic' | 'pdf' | 'text' | 'office' | 'archive' | 'other'
type Entry = { rel: string; full: string; size: number; kind: EntryKind; view?: string; number?: number; problem?: string }

export type ArchiveProgress = { onStage?: (text: string) => void; signal?: AbortSignal }
export type PreparedArchive = { dir: string; blocks: Block[]; note: string; inlineBytes: number }

export function isArchiveName(name: string) {
  return archivePattern.test(name)
}

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1).replace('.', ',') + ' МБ'

function kindOf(name: string): EntryKind {
  const ext = extname(name).slice(1).toLowerCase()
  if (isHeicName(name)) return 'heic'
  if (isImageName(name)) return 'image'
  if (ext === 'pdf') return 'pdf'
  if (textExtensions.has(ext)) return 'text'
  if (officeExtensions.has(ext)) return 'office'
  if (nestedArchive.test(name)) return 'archive'
  return 'other'
}

function isJunk(name: string) {
  const lower = name.toLowerCase()
  return lower === '__macosx' || lower.startsWith('._') || junkNames.has(lower)
}

/** Убрать мусор и собрать список файлов (ссылки и всё, что не обычный файл, пропускаются). */
function collect(root: string): { entries: Entry[]; junk: number } {
  const entries: Entry[] = []
  let junk = 0
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (isJunk(name)) {
        const info = lstatSync(full)
        junk += info.isDirectory() ? Math.max(1, countFiles(full)) : 1
        rmSync(full, { recursive: true, force: true })
        continue
      }
      const info = lstatSync(full)
      if (info.isDirectory()) { walk(full); continue }
      if (!info.isFile()) continue
      entries.push({ rel: relative(root, full), full, size: info.size, kind: kindOf(name) })
    }
  }
  walk(root)
  entries.sort((a, b) => a.rel.localeCompare(b.rel, 'ru', { numeric: true }))
  return { entries, junk }
}

function countFiles(dir: string): number {
  let count = 0
  for (const name of readdirSync(dir)) {
    const info = lstatSync(join(dir, name))
    count += info.isDirectory() ? countFiles(join(dir, name)) : 1
  }
  return count
}

async function pool<T>(items: T[], fn: (item: T, index: number) => Promise<void>, signal?: AbortSignal) {
  const limit = Math.max(1, Math.min(4, availableParallelism() - 1, items.length))
  let next = 0
  let failed = false
  const worker = async () => {
    while (next < items.length && !failed) {
      if (signal?.aborted) { failed = true; signal.throwIfAborted() }
      const index = next++
      try {
        await fn(items[index]!, index)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  // Ждём все потоки, даже если один упал: иначе остальные писали бы в папку, которую уже удаляют.
  const results = await Promise.allSettled(Array.from({ length: limit }, worker))
  signal?.throwIfAborted()
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
  if (failure) throw failure.reason
}

/** Этапы не чаще раза в 0,4 с, последний — всегда. */
function throttled(onStage?: (text: string) => void) {
  let last = 0
  return (text: string, force = false) => {
    if (!onStage) return
    const now = Date.now()
    if (!force && now - last < 400) return
    last = now
    onStage(text)
  }
}

function ensureRoom(dir: string, need: number) {
  const disk = statfsSync(dir)
  const free = Number(disk.bavail) * Number(disk.bsize) - 1024 * 1024 * 1024
  if (free < need) throw new Error(`на диске мало места: нужно около ${mb(need)}, свободно ${mb(Math.max(0, free))} сверх 1 ГБ запаса`)
}

export function preparedPath(owner: FolderOwner, chatId: string, attachmentId: string) {
  if (!idPattern.test(chatId) || !idPattern.test(attachmentId)) throw new Error('Неверный идентификатор вложения.')
  return join(foldersRoot, owner.username.toLowerCase(), preparedDirName, chatId, attachmentId)
}

/** Готовит архив для модели. При ошибке или «Стопе» папка удаляется целиком. */
export async function prepareArchive(
  row: { id: string; chat_id: string; name: string; path: string; size: number },
  owner: FolderOwner,
  options: ArchiveProgress & { budgetBytes: number; toolsHint?: string } = { budgetBytes: 24 * 1024 * 1024 },
): Promise<PreparedArchive> {
  const { signal } = options
  const stage = throttled(options.onStage)
  const base = preparedPath(owner, row.chat_id, row.id)
  rmSync(base, { recursive: true, force: true })
  // Обычной учётке prepareFolder проверяет, что путь внутри её области, и создаёт папку.
  const dir = owner.primary ? base : prepareFolder(owner, base)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    return await run(row, owner, dir, options, stage, signal)
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

async function run(
  row: { name: string; path: string; size: number },
  owner: FolderOwner,
  dir: string,
  options: { budgetBytes: number; toolsHint?: string },
  stage: (text: string, force?: boolean) => void,
  signal?: AbortSignal,
): Promise<PreparedArchive> {
  // 1. Распаковка.
  stage(`Распаковываем архив «${row.name}» (${mb(row.size)})…`, true)
  const filesDir = join(dir, 'files')
  const extracted = await extractArchive(row.path, filesDir)
  signal?.throwIfAborted()
  const { entries, junk } = collect(filesDir)
  if (!entries.length) throw new Error('в архиве нет файлов')

  // 2. HEIC → JPEG в полном размере (из них потом делаются копии для модели).
  const heics = entries.filter(entry => entry.kind === 'heic')
  if (heics.length) {
    ensureRoom(dir, heics.reduce((sum, entry) => sum + entry.size, 0) * 2)
    let done = 0
    await pool(heics, async (entry) => {
      const target = join(dir, 'jpg', entry.rel.slice(0, entry.rel.length - extname(entry.rel).length) + '.jpg')
      try {
        mkdirSync(dirname(target), { recursive: true })
        if (existsSync(target) || isLink(target)) throw new Error('имя занято')
        await heicToJpeg(entry.full, target, 85)
        entry.view = target
      } catch (error) {
        entry.problem = error instanceof Error ? error.message : 'ошибка'
      }
      stage(`Переводим фото HEIC в JPEG: ${++done} из ${heics.length}…`, done === heics.length)
    }, signal)
  }
  for (const entry of entries) if (entry.kind === 'image') entry.view = entry.full

  // 3. Копии для модели (1568 px, без EXIF) — заранее, в кэш: открывать страницы потом мгновенно.
  const photos = entries.filter(entry => entry.view)
  let compressed = 0
  await pool(photos, async (entry) => {
    try {
      await prepareModelImage(entry.view!, 'full')
    } catch (error) {
      entry.problem = error instanceof Error ? error.message : 'ошибка'
      entry.view = undefined
    }
    stage(`Сжимаем фото для модели: ${++compressed} из ${photos.length}…`, compressed === photos.length)
  }, signal)
  const viewable = photos.filter(entry => entry.view)
  viewable.forEach((entry, index) => { entry.number = index + 1 })

  // 4. Обзорные листы по 48 фото.
  const blocks: Block[] = []
  let inline = 0
  const sheetsDir = join(dir, 'sheets')
  const sheetCount = Math.min(maxSheets, Math.ceil(viewable.length / maxSheetImages))
  const sheetNotes: string[] = []
  if (sheetCount) mkdirSync(sheetsDir, { recursive: true })
  for (let sheet = 0; sheet < sheetCount; sheet++) {
    signal?.throwIfAborted()
    stage(`Собираем обзорные листы: ${sheet + 1} из ${sheetCount}…`, true)
    const part = viewable.slice(sheet * maxSheetImages, (sheet + 1) * maxSheetImages)
    const { meta, data } = await contactSheet(part.map(entry => entry.view!), part.map(entry => basename(entry.rel)), part[0]!.number!)
    if (inline + data.length > options.budgetBytes) break
    inline += data.length
    writeFileSync(join(sheetsDir, `list-${sheet + 1}.jpg`), data, { mode: 0o644 })
    blocks.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: data.toString('base64') } })
    for (const bad of meta.bad ?? []) {
      const entry = part[bad - 1]
      if (entry) entry.problem = 'не открылось на обзорном листе'
    }
    sheetNotes.push(`лист ${sheet + 1}: фото ${part[0]!.number}–${part[part.length - 1]!.number}`)
  }

  // 5. Документы: небольшие PDF — как есть, текст — в сообщение, Word/Excel/PowerPoint — в текст.
  const docBlocks: Block[] = []
  let textChars = 0
  const pdfs = entries.filter(entry => entry.kind === 'pdf')
  for (const entry of pdfs.slice(0, maxPdfInline)) {
    if (entry.size > maxPdfBytes || inline + entry.size > options.budgetBytes) continue
    inline += entry.size
    docBlocks.push({ type: 'document', title: entry.rel, source: { type: 'base64', media_type: 'application/pdf', data: readFileSync(entry.full).toString('base64') } })
    entry.view = 'приложен к сообщению'
  }
  for (const entry of entries.filter(item => item.kind === 'text')) {
    if (entry.size > maxTextFileBytes || textChars >= maxTextChars) continue
    let text = readFileSync(entry.full, 'utf8')
    const cut = text.length > maxTextChars - textChars
    if (cut) text = text.slice(0, maxTextChars - textChars)
    textChars += text.length
    docBlocks.push({ type: 'text', text: `Файл «${entry.rel}» из архива${cut ? ' (начало)' : ''}:\n<file>\n${text}\n</file>` })
    entry.view = 'текст в сообщении'
  }
  const office = entries.filter(entry => entry.kind === 'office').slice(0, maxOfficeDocs)
  if (office.length) {
    const { folderConvert } = await import('./file-tools')
    const textDir = join(dir, 'text')
    mkdirSync(textDir, { recursive: true })
    for (const [index, entry] of office.entries()) {
      signal?.throwIfAborted()
      stage(`Достаём текст из документов: ${index + 1} из ${office.length}…`, true)
      try {
        const reply = await folderConvert(owner, [dir], entry.full, { action: 'text', output: textDir })
        const made = /^Готово: (.+?) \(/.exec(reply)?.[1]
        if (!made) throw new Error('текст не получен')
        entry.view = made
        if (textChars < maxTextChars) {
          let text = readFileSync(made, 'utf8')
          const limit = Math.min(maxDocChars, maxTextChars - textChars)
          const cut = text.length > limit
          if (cut) text = text.slice(0, limit)
          textChars += text.length
          docBlocks.push({ type: 'text', text: `Текст документа «${entry.rel}» из архива${cut ? ' (начало, весь — в ' + made + ')' : ''}:\n<file>\n${text}\n</file>` })
        }
      } catch (error) {
        entry.problem = 'текст не достать: ' + (error instanceof Error ? error.message : 'ошибка').slice(0, 150)
      }
    }
  }
  blocks.push(...docBlocks)

  // 6. Опись — в сообщение (до 400 строк) и полностью в файл ОПИСЬ.txt.
  // Папка пишется один раз заголовком, в строке — только имя, размер и номер на листе. Путь «открыть»
  // задаётся правилом (см. note): с путём в каждой строке опись 139 фото весила 67 КБ (~20 тыс. токенов).
  const short = (path: string) => path.startsWith(dir + '/') ? path.slice(dir.length + 1) : path
  const lines: string[] = []
  let folder: string | undefined
  for (const entry of entries) {
    const parent = dirname(entry.rel)
    if (parent !== folder) {
      folder = parent
      lines.push(parent === '.' ? 'Корень архива:' : `Папка «${parent}»:`)
    }
    // Нестандартный путь (текст из документа, PDF в сообщении) пишется явно; фото открываются по правилу.
    const extra = entry.number ? ''
      : entry.view ? ' — ' + (entry.view.startsWith('/') ? 'текст: ' + short(entry.view) : entry.view)
        : entry.kind === 'archive' ? ' — вложенный архив, не распакован' : ''
    const label = entry.number ? `№${entry.number}` : '–'
    lines.push(`${label} ${basename(entry.rel)} — ${mb(entry.size)}${extra}${entry.problem ? ' — ⚠ ' + entry.problem : ''}`)
  }
  writeFileSync(join(dir, 'ОПИСЬ.txt'), lines.join('\n') + '\n', { mode: 0o644 })
  const count = (kind: EntryKind) => entries.filter(entry => entry.kind === kind).length
  const summary = [
    count('image') + count('heic') ? `фото ${count('image') + count('heic')}${count('heic') ? ` (из них HEIC ${count('heic')}, переведены в JPEG: ${heics.filter(entry => entry.view).length})` : ''}` : '',
    count('pdf') ? `PDF ${count('pdf')}` : '',
    count('office') ? `документов Word/Excel/PowerPoint ${count('office')}` : '',
    count('text') ? `текстовых ${count('text')}` : '',
    count('archive') ? `вложенных архивов ${count('archive')}` : '',
    count('other') ? `прочих ${count('other')}` : '',
  ].filter(Boolean).join(', ')
  const problems = entries.filter(entry => entry.problem).length
  const note = [
    `- архив «${row.name}» (${mb(row.size)}): сервер сам распаковал и подготовил его. Папка: ${dir}`
      + (extracted.via ? ` (распакован${extracted.via})` : '') + '.',
    `  Внутри ${entries.length} файлов: ${summary}.`
      + (junk ? ` Служебные файлы macOS/Windows отброшены: ${junk}.` : '')
      + (extracted.skipped ? ` Пропущено опасных записей: ${extracted.skipped}.` : '')
      + (problems ? ` Не удалось обработать: ${problems} (⚠ в описи).` : ''),
    sheetNotes.length
      ? `  К сообщению приложены обзорные листы (${sheetNotes.join('; ')}); номер на листе = номер фото в описи.`
        + (viewable.length > sheetNotes.length * maxSheetImages ? ` Не на листах: фото с №${sheetNotes.length * maxSheetImages + 1} — FolderContactSheet.` : '')
      : '',
    viewable.length ? '  Мелкий текст на листах не читается: чтобы прочитать страницу, открой её '
      + (options.toolsHint ?? '(FolderRead, size: full)') + '. Пути от папки архива (выше): фото HEIC — jpg/<папка>/<имя без .heic>.jpg, '
      + 'остальные — files/<папка>/<имя>. Копии уже сжаты, открываются сразу. Открывай только нужные страницы.' : '',
    '  Все файлы архива — в files/. Опись (№ — номер на листе)'
      + `${lines.length > maxInventoryLines ? `, первые ${maxInventoryLines} строк из ${lines.length}; полностью — ОПИСЬ.txt` : ''}:`,
    ...lines.slice(0, maxInventoryLines).map(line => '  ' + line),
  ].filter(Boolean).join('\n')
  stage('Архив подготовлен.', true)
  return { dir, blocks, note, inlineBytes: inline }
}

/* ---------- Очистка ---------- */

function userAreas(): string[] {
  try {
    return readdirSync(foldersRoot).map(name => join(foldersRoot, name, preparedDirName)).filter(path => existsSync(path) && !isLink(path))
  } catch {
    return []
  }
}

/** Удалить подготовленные архивы чата (при удалении чата). */
export function removePreparedForChat(chatId: string) {
  if (!idPattern.test(chatId)) return
  for (const area of userAreas()) rmSync(join(area, chatId), { recursive: true, force: true })
}

/** Удалить подготовленный архив одного вложения (по сроку хранения). */
export function removePreparedAttachment(chatId: string, attachmentId: string) {
  if (!idPattern.test(chatId) || !idPattern.test(attachmentId)) return
  for (const area of userAreas()) {
    const chatDir = join(area, chatId)
    rmSync(join(chatDir, attachmentId), { recursive: true, force: true })
    try { if (!readdirSync(chatDir).length) rmSync(chatDir, { recursive: true, force: true }) } catch { /* папки нет */ }
  }
}
