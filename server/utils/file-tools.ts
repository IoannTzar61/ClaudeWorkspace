import { execFile, execFileSync } from 'node:child_process'
import {
  chmodSync, constants, copyFileSync, cpSync, existsSync, lchownSync, lstatSync, mkdirSync, mkdtempSync,
  readdirSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { isLink, resolveInFolders, type FolderOwner } from './folders'

/**
 * Работа с документами, архивами и медиа для «Обычного чата» (v0.9.6): FolderExtract (7z/rar/iso…) и FolderConvert.
 *
 * Чужие файлы разбирают сложные программы (LibreOffice, ffmpeg, 7-Zip, pandoc, tesseract), поэтому каждая запускается
 * в песочнице: копия файла во временной папке /var/tmp/cw-file-*, пользователь nobody без групп и capabilities,
 * без сети (unshare --net), с лимитом времени и размера файла. Область пользователя (/srv/workspace, 0700 root)
 * и файлы панели программе недоступны. Результат проверяется (только обычные файлы и папки, без ссылок),
 * переходит root и переносится в разрешённую папку под свободным именем — существующие файлы не перезаписываются.
 */

const nobody = 65534
const stageRoot = process.env.CW_FILE_STAGE || '/var/tmp'
const maxFileBytes = 20 * 1024 * 1024 * 1024
const keepFree = 1024 * 1024 * 1024
const toolSeconds = 300
const maxOutputs = 2000
const previewChars = 20_000

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1) + ' МБ'

/* ---------- Песочница ---------- */

type Stage = { root: string; input: string; out: string; work: string; done: () => void }

function chownTree(path: string, uid: number) {
  lchownSync(path, uid, uid)
  if (lstatSync(path).isDirectory()) for (const name of readdirSync(path)) chownTree(join(path, name), uid)
}

function createStage(source?: string): Stage {
  mkdirSync(stageRoot, { recursive: true })
  const root = mkdtempSync(join(stageRoot, 'cw-file-'))
  chmodSync(root, 0o700)
  for (const name of ['in', 'out', 'work', 'home', 'tmp']) mkdirSync(join(root, name), { mode: 0o700 })
  let input = ''
  try {
    if (source) {
      const ext = extname(source).toLowerCase()
      input = join(root, 'in', 'input' + (/^\.[a-z0-9]{1,10}$/.test(ext) ? ext : ''))
      copyFileSync(source, input, constants.COPYFILE_EXCL)
      chmodSync(input, 0o600)
    }
    chownTree(root, nobody)
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw error
  }
  return { root, input, out: join(root, 'out'), work: join(root, 'work'), done: () => rmSync(root, { recursive: true, force: true }) }
}

type RunOptions = { seconds?: number; maxStdout?: number }

/** Запуск программы в песочнице. Ошибка — короткий текст из stderr. */
function sandbox(stage: Stage, command: string, args: string[], options: RunOptions = {}): Promise<{ stdout: string; stderr: string }> {
  const seconds = options.seconds ?? toolSeconds
  const wrapper = ['--net', '--', 'setpriv', `--reuid=${nobody}`, `--regid=${nobody}`, '--clear-groups', '--no-new-privs',
    '--inh-caps=-all', '--bounding-set=-all', 'prlimit', `--fsize=${maxFileBytes}`, '--nofile=4096', '--',
    'timeout', '-k', '5', String(seconds), command, ...args]
  return new Promise((done, reject) => {
    execFile('unshare', wrapper, {
      cwd: stage.root,
      timeout: (seconds + 20) * 1000,
      killSignal: 'SIGKILL',
      maxBuffer: options.maxStdout ?? 4 * 1024 * 1024,
      env: {
        PATH: '/usr/local/bin:/usr/bin:/bin', HOME: join(stage.root, 'home'), TMPDIR: join(stage.root, 'tmp'),
        LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', OMP_THREAD_LIMIT: '2',
      },
    }, (error, stdout, stderr) => {
      if (!error) return done({ stdout: String(stdout), stderr: String(stderr) })
      if ((error as { code?: unknown }).code === 124 || error.killed) {
        return reject(new Error(`${command}: не уложился в ${seconds} с — возьми часть файла (start/duration, pages)`))
      }
      const text = String(stderr || stdout || error.message).trim().split('\n').filter(Boolean).slice(-4).join(' | ')
      reject(Object.assign(new Error(`${command}: ${text.slice(0, 500) || 'ошибка'}`), { stderr: String(stderr) }))
    })
  })
}

/** Для model-images.ts (v0.9.7): песочница с копиями нескольких файлов — in/0.jpg, in/1.png… */
export function createFilesStage(sources: string[]): Stage & { inputs: string[] } {
  const stage = createStage()
  const inputs: string[] = []
  try {
    sources.forEach((source, index) => {
      const ext = extname(source).toLowerCase()
      const input = join(stage.root, 'in', index + (/^\.[a-z0-9]{1,10}$/.test(ext) ? ext : ''))
      copyFileSync(source, input, constants.COPYFILE_EXCL)
      chmodSync(input, 0o600)
      lchownSync(input, nobody, nobody)
      inputs.push(input)
    })
  } catch (error) {
    stage.done()
    throw error
  }
  return { ...stage, inputs }
}

export { sandbox as runFileSandbox }

/** Проверить вывод песочницы: только файлы и папки (остальное удаляется), всё переходит root, права 0644/0755. */
function sanitizeTree(dir: string, maxFiles: number) {
  const state = { files: 0, bytes: 0, skipped: 0 }
  const walk = (current: string) => {
    // Сначала забираем папку у nobody: потом в ней ничего не подменить.
    lchownSync(current, 0, 0)
    chmodSync(current, 0o755)
    for (const raw of readdirSync(current)) {
      // v0.9.8: имена из архивов с macOS приходят в NFD — приводим к NFC, чтобы путь, набранный моделью, находился.
      // Если имя в NFC уже занято, оставляем как есть (ничего не перезаписываем).
      let name = raw
      const nfc = raw.normalize('NFC')
      if (nfc !== raw && !existsSync(join(current, nfc)) && !isLink(join(current, nfc))) {
        renameSync(join(current, raw), join(current, nfc))
        name = nfc
      }
      const full = join(current, name)
      const info = lstatSync(full)
      if (info.isDirectory()) { walk(full); continue }
      if (!info.isFile()) { rmSync(full, { force: true }); state.skipped++; continue }
      if (++state.files > maxFiles) throw new Error(`получилось больше ${maxFiles} файлов`)
      state.bytes += info.size
      lchownSync(full, 0, 0)
      chmodSync(full, 0o644)
    }
  }
  walk(dir)
  return state
}

function move(source: string, target: string) {
  try {
    renameSync(source, target)
  } catch (error) {
    if ((error as { code?: string }).code !== 'EXDEV') throw error
    cpSync(source, target, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true })
    rmSync(source, { recursive: true, force: true })
  }
}

function freeName(dir: string, name: string): string {
  const ext = /\.tar\.(gz|xz|bz2)$/i.exec(name)?.[0] ?? extname(name)
  const stem = name.slice(0, name.length - ext.length) || 'file'
  for (let n = 0; n < 500; n++) {
    const path = join(dir, n ? `${stem}-${n}${ext}` : name)
    if (!existsSync(path) && !isLink(path)) return path
  }
  throw new Error('Не нашлось свободного имени: укажи другую папку (output).')
}

function ensureRoom(dir: string, need: number) {
  const disk = statfsSync(dir)
  const free = Number(disk.bavail) * Number(disk.bsize) - keepFree
  if (free < need) throw new Error(`На диске мало места: нужно около ${mb(need)}, свободно ${mb(Math.max(0, free))} (сверх 1 ГБ запаса).`)
  return free
}

/* ---------- Распаковка через 7-Zip ---------- */

/** 7z, rar/rar5, zip (в том числе зашифрованные), iso, cab, xz/bz2/lzma, arj, lzh, wim… в новую папку target. */
export async function extractWith7z(archive: string, target: string, limit: number, maxFiles: number, password?: string) {
  if (existsSync(target) || isLink(target)) throw new Error('Папка назначения уже существует: укажите новую.')
  ensureRoom(dirname(target), lstatSync(archive).size)
  const stage = createStage(archive)
  const secret = '-p' + (password ?? '')
  try {
    const { stdout } = await sandbox(stage, '7z', ['l', '-slt', '-ba', secret, stage.input], { seconds: 120, maxStdout: 256 * 1024 * 1024 })
    let entries = 0
    let total = 0
    for (const line of stdout.split('\n')) {
      if (line.startsWith('Path = ')) entries++
      else if (line.startsWith('Size = ')) total += Number(line.slice(7)) || 0
    }
    if (!entries) throw new Error('в архиве нет файлов, или формат не поддерживается')
    if (entries > maxFiles) throw new Error(`в архиве больше ${maxFiles} файлов`)
    if (total > limit) throw new Error(`распакованный объём ${mb(total)} больше доступных ${mb(limit)}`)
    try {
      await sandbox(stage, '7z', ['x', '-y', '-bd', '-bso0', '-bsp0', secret, '-o' + stage.out, stage.input], { seconds: 280 })
    } catch (error) {
      // 7-Zip сам пропускает ссылки наружу («Dangerous link path was ignored») и завершается с ошибкой,
      // хотя остальное распаковал. Это не сбой: такие записи и так пропускаются. Другие ошибки — сбой.
      const lines = String((error as { stderr?: string }).stderr ?? '').split('\n').filter(line => /error/i.test(line))
      if (!lines.length || !lines.every(line => /dangerous link/i.test(line))) throw error
    }
    const state = sanitizeTree(stage.out, maxFiles)
    if (state.bytes > limit) throw new Error(`распакованный объём больше ${mb(limit)}`)
    const parent = dirname(target)
    if (!existsSync(parent)) mkdirSync(parent, { recursive: true })
    if (realpathSync(parent) !== parent) throw new Error('Путь изменился во время распаковки.')
    if (existsSync(target) || isLink(target)) throw new Error('Папка назначения появилась во время распаковки.')
    move(stage.out, target)
    return state
  } catch (error) {
    const text = error instanceof Error ? error.message : 'ошибка'
    if (/wrong password|can not open encrypted|encrypted/i.test(text)) {
      throw new Error(password ? 'неверный пароль архива' : 'архив зашифрован — спроси пароль у пользователя и передай password')
    }
    if (/can ?not open the file as archive|is not archive/i.test(text)) {
      throw new Error('формат не поддерживается: это не архив или он повреждён')
    }
    throw error
  } finally {
    stage.done()
  }
}

/* ---------- Типы файлов ---------- */

const groups = {
  word: ['doc', 'docx', 'docm', 'dot', 'dotx', 'odt', 'ott', 'fodt', 'rtf', 'wpd', 'wps'],
  sheet: ['xls', 'xlsx', 'xlsm', 'xlsb', 'ods', 'fods', 'csv', 'tsv'],
  slides: ['ppt', 'pptx', 'pptm', 'pps', 'ppsx', 'odp', 'fodp'],
  markup: ['md', 'markdown', 'html', 'htm', 'xhtml', 'epub', 'fb2', 'tex', 'rst', 'org', 'txt', 'text'],
  pdf: ['pdf'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff'],
  audio: ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'wma', 'amr', 'aif', 'aiff'],
  video: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'flv', '3gp', 'mpeg', 'mpg', 'ts', 'mts'],
} as const
type Kind = keyof typeof groups | 'other'

function kindOf(ext: string): Kind {
  for (const [kind, list] of Object.entries(groups)) if ((list as readonly string[]).includes(ext)) return kind as Kind
  return 'other'
}

export const convertTargets = [
  'pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'html', 'md', 'fb2',
  'xlsx', 'xls', 'ods', 'csv', 'pptx', 'ppt', 'odp',
  'png', 'jpg', 'webp', 'bmp', 'tiff', 'gif',
  'mp3', 'wav', 'ogg', 'opus', 'm4a', 'flac', 'mp4', 'webm', 'mkv', 'mov',
] as const
type Target = typeof convertTargets[number]

const officeTargets = new Set<string>(['pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'html', 'xlsx', 'xls', 'ods', 'csv', 'pptx', 'ppt', 'odp'])
const audioTargets = new Set<string>(['mp3', 'wav', 'ogg', 'opus', 'm4a', 'flac'])
const videoTargets = new Set<string>(['mp4', 'webm', 'mkv', 'mov', 'gif'])
const imageTargets = new Set<string>(['png', 'jpg', 'webp', 'bmp', 'tiff'])
const pandocReaders: Record<string, string> = {
  docx: 'docx', odt: 'odt', rtf: 'rtf', html: 'html', htm: 'html', xhtml: 'html', epub: 'epub', fb2: 'fb2',
  md: 'markdown', markdown: 'markdown', txt: 'markdown', text: 'markdown', tex: 'latex', rst: 'rst', org: 'org',
}
// docx пишется через odt (см. pandoc()), epub в --sandbox не собирается — его только читаем.
const pandocWriters: Record<string, string> = { md: 'gfm', fb2: 'fb2', docx: 'docx', odt: 'odt', html: 'html5', txt: 'plain' }
// Эти форматы LibreOffice не открывает: в pdf/xlsx… идём через docx, полученный pandoc.
const pandocOnly = new Set(['md', 'markdown', 'tex', 'rst', 'org', 'epub', 'fb2'])

/* ---------- Шаги конвертации (всё внутри песочницы) ---------- */

async function office(stage: Stage, input: string, to: string, outDir: string, pdfImport = false): Promise<string[]> {
  const filter = to === 'txt' ? 'txt:Text (encoded):UTF8'
    : to === 'csv' ? 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1' : to
  await sandbox(stage, 'soffice', ['--headless', '--norestore', '--nolockcheck', '--nodefault', '--nologo',
    '-env:UserInstallation=file://' + join(stage.root, 'home', 'lo'),
    ...(pdfImport ? ['--infilter=writer_pdf_import'] : []), '--convert-to', filter, '--outdir', outDir, input])
  const stem = basename(input, extname(input))
  const made = readdirSync(outDir).filter(name => name.startsWith(stem) && name.toLowerCase().endsWith('.' + to)).map(name => join(outDir, name))
  if (!made.length) throw new Error('LibreOffice не смог открыть или сохранить файл (повреждён, защищён паролем или формат не тот).')
  return made
}

/**
 * pandoc всегда с --sandbox: иначе картинка-ссылка в документе (![](/etc/…)) вытянула бы чужой файл в результат.
 * В Ubuntu данные pandoc лежат отдельно, и в --sandbox писатель docx их не видит. Поэтому docx = pandoc → odt
 * (шаблон reference.odt передаём явно, его готовим без данных пользователя) → LibreOffice → docx.
 */
function referenceOdt(stage: Stage) {
  const path = join(stage.root, 'in', 'reference.odt')
  if (!existsSync(path)) {
    execFileSync('pandoc', ['-o', path, '--print-default-data-file', 'reference.odt'],
      { env: { PATH: '/usr/bin:/bin', HOME: join(stage.root, 'home') }, timeout: 30_000, stdio: 'ignore' })
    lchownSync(path, nobody, nobody)
  }
  return path
}

async function pandoc(stage: Stage, input: string, fromExt: string, to: string, output: string): Promise<string> {
  const reader = pandocReaders[fromExt]
  if (to === 'docx') {
    const odt = await pandoc(stage, input, fromExt, 'odt', join(stage.work, 'step-pandoc.odt'))
    const [docx] = await office(stage, odt, 'docx', stage.work)
    return renameTo(docx!, output)
  }
  const writer = pandocWriters[to]
  if (!reader || !writer) throw new Error(`pandoc не умеет ${fromExt} → ${to}`)
  await sandbox(stage, 'pandoc', ['--sandbox', '-f', reader, '-t', writer, '--wrap=none',
    ...(to === 'odt' ? ['--reference-doc=' + referenceOdt(stage)] : []),
    ...(['html', 'fb2'].includes(to) ? ['-s', '--metadata', 'title=' + basename(input, extname(input))] : []),
    '-o', output, input])
  return output
}

function pageRange(pages: string | undefined, fallback: [number, number]): [number, number] {
  const match = /^\s*(\d{1,5})\s*(?:-\s*(\d{1,5}))?\s*$/.exec(pages ?? '')
  const first = match ? Math.max(1, Number(match[1])) : fallback[0]
  const last = match ? Math.max(first, Number(match[2] ?? match[1])) : fallback[1]
  if (last - first > 499) throw new Error('Не больше 500 страниц за раз: укажи pages, например 1-200.')
  return [first, last]
}

async function pdfImages(stage: Stage, input: string, format: 'png' | 'jpg', outDir: string, pages?: string, dpi = 110) {
  const [first, last] = pageRange(pages, [1, 50])
  await sandbox(stage, 'pdftoppm', ['-r', String(dpi), format === 'png' ? '-png' : '-jpeg', '-f', String(first), '-l', String(last),
    input, join(outDir, 'page')])
  return readdirSync(outDir).map(name => join(outDir, name))
}

async function ocr(stage: Stage, images: string[], lang: string, output: string) {
  const parts: string[] = []
  for (const [index, image] of images.sort().entries()) {
    const base = join(stage.work, 'ocr-' + index)
    await sandbox(stage, 'tesseract', [image, base, '-l', lang], { seconds: 120 })
    const text = readFileSync(base + '.txt', 'utf8').trim()
    parts.push(images.length > 1 ? `=== Страница ${index + 1} ===\n${text}` : text)
  }
  writeFileSync(output, parts.join('\n\n') + '\n')
  return output
}

function scale(width?: number) {
  return width ? `scale='min(${width},iw)':-2` : ''
}

function ffmpegArgs(input: string, output: string, to: string, options: ConvertOptions, sourceKind: Kind): string[] {
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-threads', '2']
  if (options.start) args.push('-ss', String(options.start))
  args.push('-i', input)
  if (options.duration) args.push('-t', String(options.duration))
  const filters: string[] = []
  if (audioTargets.has(to)) {
    args.push('-vn')
    const codec: Record<string, string[]> = {
      mp3: ['-c:a', 'libmp3lame', '-q:a', '2'], ogg: ['-c:a', 'libvorbis', '-q:a', '5'], opus: ['-c:a', 'libopus', '-b:a', '96k'],
      m4a: ['-c:a', 'aac', '-b:a', '192k'], flac: ['-c:a', 'flac'], wav: ['-c:a', 'pcm_s16le'],
    }
    args.push(...codec[to]!)
  } else if (to === 'gif') {
    filters.push('fps=10', scale(options.width ?? 720))
    args.push('-loop', '0')
  } else if (videoTargets.has(to)) {
    if (options.width) filters.push(scale(options.width))
    if (to === 'webm') args.push('-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus')
    else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k')
    if (to === 'mp4' || to === 'mov') args.push('-movflags', '+faststart')
  } else if (imageTargets.has(to)) {
    if (options.width) filters.push(scale(options.width))
    if (sourceKind === 'video') args.push('-frames:v', '1')
    if (to === 'jpg') args.push('-q:v', '3')
  }
  const chain = filters.filter(Boolean).join(',')
  if (chain) args.push('-vf', chain)
  args.push(output)
  return args
}

/* ---------- Инструмент FolderConvert ---------- */

export type ConvertOptions = {
  action: 'info' | 'text' | 'convert' | 'frames'
  to?: Target
  output?: string
  pages?: string
  ocr?: boolean
  lang?: 'rus+eng' | 'rus' | 'eng'
  start?: number
  duration?: number
  width?: number
  every?: number
  count?: number
}

async function probeDuration(stage: Stage): Promise<number> {
  const { stdout } = await sandbox(stage, 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', stage.input], { seconds: 60 })
  return Number(stdout.trim()) || 0
}

async function info(stage: Stage, kind: Kind): Promise<string> {
  if (kind === 'audio' || kind === 'video' || kind === 'image') {
    const { stdout } = await sandbox(stage, 'ffprobe', ['-v', 'error', '-show_entries',
      'format=format_name,duration,size,bit_rate:format_tags=title,artist,album,date,creation_time:'
      + 'stream=index,codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels,bit_rate:stream_tags=language',
      '-of', 'json', stage.input], { seconds: 60 })
    return JSON.stringify(JSON.parse(stdout))
  }
  if (kind === 'pdf') return (await sandbox(stage, 'pdfinfo', [stage.input], { seconds: 60 })).stdout.trim()
  const type = (await sandbox(stage, 'file', ['-b', stage.input], { seconds: 30 })).stdout.trim()
  const meta = (await sandbox(stage, 'exiftool', ['-S', '-q', '-x', 'Directory', '-x', 'FileName', '-x', 'FilePermissions',
    '-x', 'ExifToolVersion', stage.input], { seconds: 60 })).stdout.trim()
  return 'Тип: ' + type + (meta ? '\n' + meta : '')
}

async function toText(stage: Stage, kind: Kind, ext: string, options: ConvertOptions): Promise<string> {
  const output = join(stage.out, 'text.txt')
  const lang = options.lang ?? 'rus+eng'
  switch (kind) {
    case 'pdf': {
      // Текстовый слой — весь документ или pages; OCR (сканы) — по 50 страниц, дальше через pages.
      const range = options.pages ? pageRange(options.pages, [1, 1]) : undefined
      if (!options.ocr) {
        await sandbox(stage, 'pdftotext', ['-layout', '-enc', 'UTF-8', ...(range ? ['-f', String(range[0]), '-l', String(range[1])] : []),
          stage.input, output])
        // Скан без текстового слоя — распознаём.
        if (readFileSync(output, 'utf8').replace(/\s+/g, '').length >= 5) return output
        rmSync(output, { force: true })
      }
      const images = await pdfImages(stage, stage.input, 'png', stage.work, options.pages ?? '1-50', 200)
      return ocr(stage, images, lang, output)
    }
    case 'image': return ocr(stage, [stage.input], lang, output)
    case 'word':
      if (ext === 'doc') {
        try {
          await sandbox(stage, 'sh', ['-c', 'antiword -w 0 "$1" > "$2"', 'sh', stage.input, output])
          return output
        } catch {
          await sandbox(stage, 'sh', ['-c', 'catdoc -w -d utf-8 "$1" > "$2"', 'sh', stage.input, output])
          return output
        }
      }
      if (pandocReaders[ext]) return pandoc(stage, stage.input, ext, 'txt', output)
      return renameTo((await office(stage, stage.input, 'txt', stage.work))[0]!, output)
    case 'sheet': {
      const sheets = await office(stage, stage.input, 'csv', stage.work)
      const text = sheets.sort().map((file) => {
        const name = basename(file, '.csv').replace(/^input-?/, '') || 'Лист'
        return (sheets.length > 1 ? `=== Лист: ${name} ===\n` : '') + readFileSync(file, 'utf8')
      }).join('\n\n')
      writeFileSync(output, text)
      return output
    }
    case 'slides': {
      const [pdf] = await office(stage, stage.input, 'pdf', stage.work)
      await sandbox(stage, 'pdftotext', ['-layout', '-enc', 'UTF-8', pdf!, output])
      return output
    }
    case 'markup':
      if (ext === 'txt' || ext === 'text') throw new Error('Это уже текст: читай его FolderRead.')
      return pandoc(stage, stage.input, ext, 'txt', output)
    case 'audio':
    case 'video':
      throw new Error('Расшифровка речи в текст не установлена (Whisper). Можно: action info, извлечь звук (convert, to: mp3) или кадры (frames).')
    default:
      throw new Error('Не знаю, как достать текст из этого формата. Посмотри action: info.')
  }
}

function renameTo(source: string, target: string) {
  renameSync(source, target)
  return target
}

async function convert(stage: Stage, kind: Kind, ext: string, to: Target, options: ConvertOptions): Promise<string[]> {
  const out = (name: string) => join(stage.out, name)
  if (to === 'txt') return [await toText(stage, kind, ext, options)]
  if (to === ext && !options.width && !options.start && !options.duration) throw new Error('Файл уже в этом формате.')
  if (kind === 'pdf') {
    if (to === 'png' || to === 'jpg') return pdfImages(stage, stage.input, to, stage.out, options.pages)
    if (['docx', 'odt', 'doc', 'rtf', 'html'].includes(to)) return office(stage, stage.input, to, stage.out, true)
    throw new Error(`PDF можно перевести в txt, png, jpg, docx, odt, doc, rtf, html — не в ${to}.`)
  }
  if (kind === 'image' || kind === 'audio' || kind === 'video') {
    if (kind === 'image' && to === 'pdf') return office(stage, stage.input, 'pdf', stage.out)
    const okay = kind === 'audio' ? audioTargets.has(to)
      : kind === 'image' ? imageTargets.has(to) || to === 'gif'
        : audioTargets.has(to) || videoTargets.has(to) || imageTargets.has(to)
    if (!okay) throw new Error(`${ext} → ${to} не поддерживается.`)
    const output = out('result.' + to)
    await sandbox(stage, 'ffmpeg', ffmpegArgs(stage.input, output, to, options, kind), { seconds: 900 })
    return [output]
  }
  if (kind === 'other') throw new Error('Неизвестный формат: посмотри action: info.')
  // Документы, таблицы, презентации, разметка.
  if (to === 'png' || to === 'jpg') {
    const [pdf] = kind === 'markup' && pandocOnly.has(ext)
      ? await office(stage, await pandoc(stage, stage.input, ext, 'docx', join(stage.work, 'step.docx')), 'pdf', stage.work)
      : await office(stage, stage.input, 'pdf', stage.work)
    return pdfImages(stage, pdf!, to, stage.out, options.pages)
  }
  if (pandocWriters[to] && (pandocOnly.has(ext) || to === 'md' || to === 'fb2')) {
    if (pandocReaders[ext]) return [await pandoc(stage, stage.input, ext, to, out('result.' + to))]
    // doc, xlsx, pptx… → сначала docx через LibreOffice.
    const [docx] = await office(stage, stage.input, 'docx', stage.work)
    return [await pandoc(stage, docx!, 'docx', to, out('result.' + to))]
  }
  if (officeTargets.has(to)) {
    if (pandocOnly.has(ext)) {
      const docx = await pandoc(stage, stage.input, ext, 'docx', join(stage.work, 'step.docx'))
      return to === 'docx' ? [renameTo(docx, out('result.docx'))] : office(stage, docx, to, stage.out)
    }
    return office(stage, stage.input, to, stage.out)
  }
  throw new Error(`${ext} → ${to} не поддерживается.`)
}

/** FolderConvert: info / text / convert / frames для файла из разрешённых папок. Результат — рядом или в output. */
export async function folderConvert(owner: FolderOwner, folders: string[], input: unknown, options: ConvertOptions): Promise<string> {
  const { path: source } = resolveInFolders(owner, folders, input)
  const sourceInfo = lstatSync(source)
  if (!sourceInfo.isFile()) throw new Error('Это не обычный файл.')
  const lower = basename(source).toLowerCase()
  const ext = extname(lower).slice(1)
  const kind = kindOf(ext)
  let dir = dirname(source)
  if (options.output) {
    dir = resolveInFolders(owner, folders, options.output, true).path
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o755 })
    if (realpathSync(dir) !== dir || !lstatSync(dir).isDirectory()) throw new Error('output должен быть папкой внутри разрешённых.')
  }
  if (options.action !== 'info') ensureRoom(dir, sourceInfo.size * 3)
  const stage = createStage(source)
  try {
    if (options.action === 'info') {
      return `${source} (${mb(sourceInfo.size)}, тип: ${kind === 'other' ? 'неизвестный' : kind}):\n` + (await info(stage, kind)).slice(0, 12_000)
    }
    let made: string[]
    let suffix = ''
    if (options.action === 'text') {
      made = [await toText(stage, kind, ext, options)]
    } else if (options.action === 'frames') {
      if (kind !== 'video') throw new Error('Кадры можно взять только из видео.')
      const count = Math.min(100, Math.max(1, options.count ?? 12))
      let every = options.every
      if (!every) every = Math.max(0.1, ((await probeDuration(stage)) - (options.start ?? 0)) / count)
      const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-threads', '2']
      if (options.start) args.push('-ss', String(options.start))
      args.push('-i', stage.input, '-vf', `fps=1/${every.toFixed(3)},${scale(options.width ?? 1280)}`, '-frames:v', String(count),
        '-q:v', '3', join(stage.out, 'frame-%03d.jpg'))
      await sandbox(stage, 'ffmpeg', args, { seconds: 600 })
      made = readdirSync(stage.out).map(name => join(stage.out, name))
      suffix = 'frames'
    } else {
      if (!options.to) throw new Error('Для convert укажи to — целевой формат.')
      made = await convert(stage, kind, ext, options.to, options)
      suffix = options.to === 'png' || options.to === 'jpg' ? 'pages' : options.to
    }
    // Промежуточные файлы в out не нужны: оставляем только результат.
    const keep = new Set(made)
    for (const name of readdirSync(stage.out)) if (!keep.has(join(stage.out, name))) rmSync(join(stage.out, name), { recursive: true, force: true })
    const state = sanitizeTree(stage.out, maxOutputs)
    if (!state.files) throw new Error('Программа не создала файл.')
    ensureRoom(dir, state.bytes)
    const stem = basename(source).slice(0, basename(source).length - extname(source).length) || 'file'
    let result: string
    if (made.length === 1) {
      const outExt = extname(made[0]!).slice(1)
      result = freeName(dir, `${stem}.${outExt}`)
      move(made[0]!, result)
    } else {
      result = freeName(dir, `${stem}-${suffix}`)
      move(stage.out, result)
    }
    let reply = made.length === 1 ? `Готово: ${result} (${mb(lstatSync(result).size)}).`
      : `Готово: ${state.files} файлов (${mb(state.bytes)}) в папке ${result}: `
        + readdirSync(result).sort().slice(0, 40).join(', ') + (state.files > 40 ? ', …' : '') + '.'
    if (made.length === 1 && extname(result) === '.txt') {
      const text = readFileSync(result, 'utf8')
      reply += `\nТекст (${text.length} символов${text.length > previewChars ? `, показаны первые ${previewChars}; дальше — FolderRead` : ''}):\n`
        + text.slice(0, previewChars)
    } else {
      reply += ' Картинки можно посмотреть через FolderRead, отдать пользователю — FolderShare (папку — сначала FolderPack).'
    }
    return reply
  } finally {
    stage.done()
  }
}
