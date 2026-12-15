import { createHash } from 'node:crypto'
import {
  chmodSync, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync,
  statSync, writeFileSync,
} from 'node:fs'
import { basename, extname, join } from 'node:path'
import { createFilesStage, runFileSandbox } from './file-tools'
import { isLink, resolveInFolders, type FolderOwner } from './folders'

/**
 * v0.9.7 (п. 5.3): картинки для модели пережимаются на сервере.
 *
 * Оригинал фото с телефона — 4000 px и 3–8 МБ. Модель всё равно видит не больше ~1568 px, а в истории чата
 * (режим API) каждая картинка уходит заново с каждым сообщением: после пачки фото запрос упирался в 32 МБ
 * и в предел 2000 px для запросов с 20+ картинками, и чат ломался. Теперь в модель идёт копия:
 * длинная сторона 512/1024/1568 px, поворот по EXIF, без метаданных (там бывает геолокация), JPEG ~85
 * или PNG для скриншотов и прозрачности. Оригинал не меняется.
 *
 * Чужую картинку разбирает PIL в песочнице FolderConvert (nobody, без сети, лимиты). Готовая копия
 * кладётся в кэш по хешу содержимого: повторный просмотр не запускает PIL.
 */

export type ImageSize = 'preview' | 'normal' | 'full'
export const imageSides: Record<ImageSize, number> = { preview: 512, normal: 1024, full: 1568 }
export const maxSourceImageBytes = 200 * 1024 * 1024
/** Если PIL недоступен — как раньше: оригинал до 3,7 МБ. */
const maxRawFallbackBytes = 3_700_000
const maxOutputBytes = 8 * 1024 * 1024
const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff'])
const rawMimes: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

const stateRoot = process.env.STATE_DIRECTORY?.split(':')[0] || '/var/lib/claude-workspace'
const cacheRoot = process.env.CW_IMAGE_CACHE || join(stateRoot, 'model-images')
const cacheDays = 14
let lastCleanup = 0

export type ModelImage = {
  data: string
  mime: 'image/jpeg' | 'image/png'
  width: number
  height: number
  sourceWidth: number
  sourceHeight: number
  bytes: number
}

const script = String.raw`
import sys, os, json, math
from PIL import Image, ImageOps, ImageDraw, ImageFont
Image.MAX_IMAGE_PIXELS = 120_000_000
def load(src, side):
    im = Image.open(src)
    fmt = im.format or ''
    size0 = im.size
    if getattr(im, 'n_frames', 1) > 1: im.seek(0)
    if fmt == 'JPEG': im.draft('RGB', (side, side))
    im = ImageOps.exif_transpose(im)
    im.thumbnail((side, side), Image.LANCZOS)
    return im, fmt, size0
def flat(im):
    if im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info):
        im = im.convert('RGBA'); bg = Image.new('RGB', im.size, 'white'); bg.paste(im, mask=im.split()[3]); return bg
    return im.convert('RGB')
mode, out = sys.argv[1], sys.argv[2]
if mode == 'one':
    side, src = int(sys.argv[3]), sys.argv[4]
    im, fmt, size0 = load(src, side)
    alpha = im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info)
    path = None
    if fmt in ('PNG', 'GIF', 'BMP') or alpha:
        path = out + '.png'
        im.convert('RGBA' if alpha else 'RGB').save(path, optimize=True)
        if not alpha and os.path.getsize(path) > 2_500_000:
            os.remove(path); path = None
    if path is None:
        path = out + '.jpg'
        flat(im).save(path, quality=85, optimize=True, progressive=True)
    print(json.dumps({'file': os.path.basename(path), 'w': im.width, 'h': im.height, 'w0': size0[0], 'h0': size0[1]}))
else:
    # v0.9.8: start — номер первой картинки, чтобы номера на сетке совпадали с номерами в списке.
    tile, cols, start, labels, srcs = int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]), json.loads(sys.argv[6]), sys.argv[7:]
    label_h = 18
    rows = math.ceil(len(srcs) / cols)
    sheet = Image.new('RGB', (cols * tile, rows * (tile + label_h)), 'white')
    draw = ImageDraw.Draw(sheet)
    try: font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 12)
    except Exception: font = ImageFont.load_default()
    bad = []
    for i, src in enumerate(srcs):
        x, y = (i % cols) * tile, (i // cols) * (tile + label_h)
        try:
            im, _, _ = load(src, tile - 6)
            im = flat(im)
            sheet.paste(im, (x + (tile - im.width) // 2, y + (tile - im.height) // 2))
        except Exception:
            bad.append(i + 1)
            draw.rectangle([x + 3, y + 3, x + tile - 4, y + tile - 4], outline='#c00')
            draw.text((x + 8, y + tile // 2), 'не открылось', fill='#c00', font=font)
        text = str(start + i) + '. ' + labels[i]
        while len(text) > 4 and draw.textlength(text, font=font) > tile - 6: text = text[:-2] + '…'
        draw.text((x + 3, y + tile + 2), text, fill='black', font=font)
    path = out + '.jpg'
    sheet.save(path, quality=82, optimize=True)
    print(json.dumps({'file': os.path.basename(path), 'w': sheet.width, 'h': sheet.height, 'bad': bad}))
`

function hashFile(path: string): string {
  const hash = createHash('sha256')
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(1024 * 1024)
    for (let read = readSync(fd, buffer); read > 0; read = readSync(fd, buffer)) hash.update(buffer.subarray(0, read))
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

function sniffRaw(path: string): string {
  const fd = openSync(path, 'r')
  const head = Buffer.alloc(12)
  try { readSync(fd, head, 0, 12, 0) } finally { closeSync(fd) }
  if (head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return rawMimes.png!
  if (head[0] === 0xff && head[1] === 0xd8) return rawMimes.jpg!
  if (head.subarray(0, 4).toString('latin1') === 'GIF8') return rawMimes.gif!
  if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return rawMimes.webp!
  return ''
}

function cleanupCache() {
  if (Date.now() - lastCleanup < 3600_000) return
  lastCleanup = Date.now()
  const border = Date.now() - cacheDays * 24 * 3600_000
  try {
    for (const name of readdirSync(cacheRoot)) {
      const full = join(cacheRoot, name)
      if (lstatSync(full).mtimeMs < border) rmSync(full, { recursive: true, force: true })
    }
  } catch { /* кэша ещё нет */ }
}

/** Прочитать результат песочницы: обычный файл не больше maxOutputBytes. */
function readOutput(dir: string, name: string): Buffer {
  if (!/^[a-z]+\.(jpg|png)$/.test(name)) throw new Error('неожиданный результат')
  const path = join(dir, name)
  const info = lstatSync(path)
  if (!info.isFile() || info.size > maxOutputBytes) throw new Error('неожиданный результат')
  return readFileSync(path)
}

async function runScript(sources: string[], args: (inputs: string[]) => string[], seconds: number) {
  const stage = createFilesStage(sources)
  try {
    const { stdout } = await runFileSandbox(stage, 'python3', ['-I', '-c', script, ...args(stage.inputs)], { seconds })
    const meta = JSON.parse(stdout.trim().split('\n').pop() || '{}') as { file: string; w: number; h: number; w0?: number; h0?: number; bad?: number[] }
    return { meta, data: readOutput(stage.out, meta.file) }
  } finally {
    stage.done()
  }
}

/**
 * Копия картинки для модели: длинная сторона не больше imageSides[size]. Из кэша, если уже делали.
 * Если PIL не справился, а оригинал png/jpg/gif/webp до 3,7 МБ — отдаём оригинал, как до v0.9.7.
 */
export async function prepareModelImage(path: string, size: ImageSize = 'normal'): Promise<ModelImage> {
  const info = statSync(path)
  if (!info.isFile()) throw new Error('Это не обычный файл.')
  if (info.size > maxSourceImageBytes) throw new Error('Картинка больше 200 МБ.')
  const side = imageSides[size]
  const key = hashFile(path) + '-' + side
  const metaPath = join(cacheRoot, key + '.json')
  try {
    const cached = JSON.parse(readFileSync(metaPath, 'utf8')) as Omit<ModelImage, 'data'>
    const data = readFileSync(join(cacheRoot, key + (cached.mime === 'image/png' ? '.png' : '.jpg')))
    return { ...cached, data: data.toString('base64'), bytes: data.length }
  } catch { /* нет в кэше */ }
  // v0.9.8: HEIC сначала переводится в JPEG (PIL его не читает), дальше — как обычное фото.
  let source = path
  let heicTemp = ''
  if (isHeicName(path)) {
    mkdirSync(cacheRoot, { recursive: true, mode: 0o700 })
    heicTemp = mkdtempSync(join(cacheRoot, 'heic-'))
    source = join(heicTemp, 'source.jpg')
    try {
      await heicToJpeg(path, source)
    } catch (error) {
      rmSync(heicTemp, { recursive: true, force: true })
      throw error
    }
  }
  try {
    const { meta, data } = await runScript([source], inputs => ['one', 'out/image', String(side), inputs[0]!], 120)
    const image: Omit<ModelImage, 'data'> = {
      mime: meta.file.endsWith('.png') ? 'image/png' : 'image/jpeg',
      width: meta.w, height: meta.h, sourceWidth: meta.w0 ?? meta.w, sourceHeight: meta.h0 ?? meta.h, bytes: data.length,
    }
    try {
      mkdirSync(cacheRoot, { recursive: true, mode: 0o700 })
      writeFileSync(join(cacheRoot, key + (image.mime === 'image/png' ? '.png' : '.jpg')), data, { mode: 0o600 })
      writeFileSync(metaPath, JSON.stringify(image), { mode: 0o600 })
      cleanupCache()
    } catch { /* кэш не обязателен */ }
    return { ...image, data: data.toString('base64') }
  } catch (error) {
    const text = error instanceof Error ? error.message : 'ошибка'
    const badImage = /DecompressionBomb|exceeds limit|cannot identify|UnidentifiedImage|truncated|broken data/i.test(text)
    const mime = sniffRaw(path)
    if (!badImage && mime && info.size <= maxRawFallbackBytes) {
      const data = readFileSync(path)
      console.warn('[model-images] не удалось уменьшить, отдаю оригинал:', error instanceof Error ? error.message : error)
      return { data: data.toString('base64'), mime: mime as ModelImage['mime'], width: 0, height: 0, sourceWidth: 0, sourceHeight: 0, bytes: data.length }
    }
    throw new Error(/DecompressionBomb|exceeds limit/i.test(text)
      ? 'Картинка больше 120 мегапикселей — уменьши её FolderConvert (convert, width).'
      : /cannot identify|UnidentifiedImage/i.test(text) ? 'Содержимое не похоже на картинку.' : 'Не удалось подготовить картинку: ' + text.slice(0, 200))
  } finally {
    if (heicTemp) rmSync(heicTemp, { recursive: true, force: true })
  }
}

/** Текст к картинке для модели: что она видит и во сколько раз уменьшено. */
export function describeModelImage(name: string, image: ModelImage): string {
  if (!image.width) return `${name}: оригинал (уменьшить не удалось).`
  const scaled = image.sourceWidth > image.width ? `${image.sourceWidth}×${image.sourceHeight} → ` : ''
  return `${name}: ${scaled}${image.width}×${image.height} px, ${(image.bytes / 1024).toFixed(0)} КБ.`
}

export function isImageName(name: string) {
  return imageExtensions.has(extname(name).slice(1).toLowerCase())
}

/* ---------- Превью-сетка (FolderContactSheet) ---------- */

export const maxSheetImages = 48

/** Размеры сетки: вся картинка не больше ~1568 px по длинной стороне. */
export function sheetLayout(count: number): { cols: number; tile: number } {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)))
  const rows = Math.max(1, Math.ceil(count / cols))
  const tile = Math.max(96, Math.min(400, Math.floor(1560 / cols), Math.floor(1560 / rows) - 18))
  return { cols, tile }
}

/** Картинки в папке по имени (без ссылок и вложенных папок). */
export function listFolderImages(dir: string): string[] {
  return readdirSync(dir)
    .filter(name => isImageName(name))
    .map(name => join(dir, name))
    .filter((full) => {
      if (isLink(full)) return false
      const info = lstatSync(full)
      return info.isFile() && info.size > 0 && info.size <= maxSourceImageBytes
    })
    .sort((a, b) => basename(a).localeCompare(basename(b), 'ru', { numeric: true }))
}

/** Сетка из готового списка файлов (до maxSheetImages); номера на ней начинаются со start. */
export async function contactSheet(files: string[], labels: string[], start = 1) {
  if (!files.length || files.length > maxSheetImages) throw new Error(`В сетке от 1 до ${maxSheetImages} картинок.`)
  const { cols, tile } = sheetLayout(files.length)
  return runScript(files, inputs => ['sheet', 'out/sheet', String(tile), String(cols), String(start), JSON.stringify(labels), ...inputs], 300)
}

/* ---------- HEIC/HEIF (фото iPhone), v0.9.8 ---------- */

const heicExtensions = new Set(['heic', 'heif', 'hif'])
const maxHeicOutputBytes = 128 * 1024 * 1024

export function isHeicName(name: string) {
  return heicExtensions.has(extname(name).slice(1).toLowerCase())
}

/**
 * Убрать из JPEG метаданные без перекодирования: сегменты APP1 (EXIF, XMP), APP13 (IPTC) и комментарии.
 * APP0 (JFIF) и APP2 (цветовой профиль ICC) остаются. Если файл не похож на JPEG, он возвращается как есть.
 */
export function stripJpegMetadata(data: Buffer): Buffer {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return data
  const parts: Buffer[] = [data.subarray(0, 2)]
  let pos = 2
  while (pos + 4 <= data.length) {
    if (data[pos] !== 0xff) return data
    const marker = data[pos + 1]!
    if (marker === 0xff) { pos++; continue } // заполнитель
    if (marker === 0xda || marker === 0xd9) { parts.push(data.subarray(pos)); return Buffer.concat(parts) } // дальше сжатые данные
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { parts.push(data.subarray(pos, pos + 2)); pos += 2; continue }
    const length = data.readUInt16BE(pos + 2)
    if (length < 2 || pos + 2 + length > data.length) return data
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe
    if (!drop) parts.push(data.subarray(pos, pos + 2 + length))
    pos += 2 + length
  }
  return data
}

/**
 * HEIC → JPEG в полном размере через heif-convert (libheif) в песочнице. Поворот из HEIC применяется,
 * тег поворота в EXIF libheif сбрасывает, так что второй раз фото не повернётся. Результат — новый файл dest.
 */
export async function heicToJpeg(source: string, dest: string, quality = 90): Promise<void> {
  const stage = createFilesStage([source])
  try {
    await runFileSandbox(stage, 'heif-convert', ['--quiet', '-q', String(quality), stage.inputs[0]!, join(stage.out, 'page.jpg')], { seconds: 120 })
    // В HEIC может быть несколько снимков (page-1.jpg, page-2.jpg…): берём первый.
    const made = readdirSync(stage.out).filter(name => /^page(-\d+)?\.jpg$/.test(name))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    if (!made.length) throw new Error('heif-convert не создал файл')
    const result = join(stage.out, made[0]!)
    const info = lstatSync(result)
    if (!info.isFile() || info.size > maxHeicOutputBytes) throw new Error('неожиданный результат heif-convert')
    // EXIF (в нём может быть геолокация) в промежуточный JPEG не пишем: файл лежит на диске до 30 дней.
    writeFileSync(dest, stripJpegMetadata(readFileSync(result)), { flag: 'wx', mode: 0o644 })
    chmodSync(dest, 0o644)
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    throw new Error(/ENOENT|not found/i.test(text) && !/page/.test(text)
      ? 'HEIC не перевести: на сервере нет heif-convert (пакет libheif-examples).'
      : 'HEIC не удалось перевести в JPEG: ' + text.slice(0, 200))
  } finally {
    stage.done()
  }
}

export async function folderContactSheet(owner: FolderOwner, folders: string[], input: unknown, start = 1, limit = 36) {
  const { path: dir } = resolveInFolders(owner, folders, input)
  if (!lstatSync(dir).isDirectory()) throw new Error('Укажи папку с картинками.')
  const all = listFolderImages(dir)
  if (!all.length) throw new Error('В папке нет картинок (png, jpg, gif, webp, bmp, tif). Фото HEIC сетка не берёт: '
    + 'их открывает FolderRead, а архив с HEIC сервер готовит сам при отправке.')
  const from = Math.min(Math.max(1, start), all.length)
  const files = all.slice(from - 1, from - 1 + Math.min(limit, maxSheetImages))
  const { meta, data } = await contactSheet(files, files.map(file => basename(file)), from)
  const to = from + files.length - 1
  const lines = files.map((file, index) => `${from + index}. ${basename(file)}`)
  let text = `Превью-сетка ${dir}: картинки ${from}–${to} из ${all.length} (номер на сетке = номер в списке), `
    + `${meta.w}×${meta.h} px.\n` + lines.join('\n')
  if (meta.bad?.length) text += `\nНе открылись: ${meta.bad.map(n => n + from - 1).join(', ')}.`
  if (to < all.length) text += `\nДальше: FolderContactSheet с start: ${to + 1}.`
  text += '\nКонкретное фото подробнее — FolderRead (size: normal или full).'
  return { data: data.toString('base64'), mime: 'image/jpeg' as const, text }
}
