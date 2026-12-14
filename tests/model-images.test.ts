import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/*
 * v0.9.7 (п. 5.3): фото для модели уменьшаются на сервере, пачка фото — превью-сеткой.
 * Проверки с PIL в песочнице идут только от root и при установленных программах.
 */
const root = mkdtempSync(join(tmpdir(), 'cw-test-images-'))
process.env.WORKSPACE_FOLDERS_ROOT = join(root, 'workspace')
process.env.CW_IMAGE_CACHE = join(root, 'cache')
// Своя папка для песочницы: file-tools.test.ts параллельно проверяет, что в /var/tmp не осталось cw-file-*.
const stage = mkdtempSync('/var/tmp/cw-test-stage-')
chmodSync(stage, 0o711)
process.env.CW_FILE_STAGE = stage
const folders = await import('../server/utils/folders.ts')
const images = await import('../server/utils/model-images.ts')
const user = { primary: false, username: 'Olga' }
after(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(stage, { recursive: true, force: true })
})

function has(...commands: string[]) {
  return commands.every((command) => {
    try { execFileSync('sh', ['-c', 'command -v ' + command], { stdio: 'ignore' }); return true } catch { return false }
  })
}
function hasPil() {
  try { execFileSync('python3', ['-I', '-c', 'import PIL'], { stdio: 'ignore' }); return true } catch { return false }
}
const ready = process.getuid?.() === 0 && has('unshare', 'setpriv', 'prlimit', 'python3') && hasPil()

/** Фото 4000×3000 с EXIF (поворот 6 = «телефон держали вертикально» и GPS), скриншот PNG и пачка фото. */
const makeScript = String.raw`
import sys, os
from PIL import Image
d = sys.argv[1]
im = Image.new('RGB', (4000, 3000), (200, 80, 40))
exif = Image.Exif(); exif[0x0112] = 6; exif[0x010f] = 'SecretPhoneMaker'
im.save(os.path.join(d, 'photo.jpg'), quality=95, exif=exif.tobytes())
Image.new('RGB', (2560, 1440), 'white').save(os.path.join(d, 'screen.png'))
os.makedirs(os.path.join(d, 'batch'))
for i in range(30):
    Image.new('RGB', (4000, 3000), (i * 8, 100, 200)).save(os.path.join(d, 'batch', 'IMG_%04d.jpg' % (i + 1)), quality=90)
open(os.path.join(d, 'batch', 'broken.jpg'), 'wb').write(b'\xff\xd8\xff not really')
`

test('сетка не больше ~1568 px по длинной стороне', () => {
  for (const count of [1, 4, 12, 36, 48]) {
    const { cols, tile } = images.sheetLayout(count)
    const rows = Math.ceil(count / cols)
    assert.ok(cols * tile <= 1568, `ширина при ${count}`)
    assert.ok(rows * (tile + 18) <= 1568, `высота при ${count}`)
  }
})

test('фото уменьшается, поворачивается по EXIF и теряет метаданные; результат кэшируется', { skip: !ready }, async () => {
  const dir = folders.prepareFolder(user, 'photos')
  execFileSync('python3', ['-I', '-c', makeScript, dir])
  const normal = await images.prepareModelImage(join(dir, 'photo.jpg'), 'normal')
  assert.equal(normal.mime, 'image/jpeg')
  assert.deepEqual([normal.width, normal.height], [768, 1024], 'повёрнуто вертикально и уменьшено до 1024')
  assert.deepEqual([normal.sourceWidth, normal.sourceHeight], [4000, 3000])
  const bytes = Buffer.from(normal.data, 'base64')
  assert.ok(!bytes.includes('SecretPhoneMaker'), 'EXIF удалён')
  assert.ok(bytes.length < 400_000, 'копия маленькая: ' + bytes.length)
  const preview = await images.prepareModelImage(join(dir, 'photo.jpg'), 'preview')
  assert.equal(Math.max(preview.width, preview.height), 512)
  const cached = readdirSync(process.env.CW_IMAGE_CACHE!).length
  await images.prepareModelImage(join(dir, 'photo.jpg'), 'normal')
  assert.equal(readdirSync(process.env.CW_IMAGE_CACHE!).length, cached, 'второй раз — из кэша')
  const screen = await images.prepareModelImage(join(dir, 'screen.png'), 'full')
  assert.equal(screen.mime, 'image/png', 'скриншот остаётся PNG')
  assert.deepEqual([screen.width, screen.height], [1568, 882])
})

test('30 фото по 4000 px: сетка одной картинкой, битый файл не роняет её', { skip: !ready }, async () => {
  const dir = folders.prepareFolder(user, 'photos')
  const batch = join(dir, 'batch')
  const sheet = await images.folderContactSheet(user, [dir], batch)
  assert.equal(sheet.mime, 'image/jpeg')
  assert.match(sheet.text, /картинки 1–31 из 31/)
  assert.match(sheet.text, /Не открылись: 1\b/, 'broken.jpg по имени идёт первым')
  assert.ok(Buffer.from(sheet.data, 'base64').length < 1_500_000)
  const page = await images.folderContactSheet(user, [dir], batch, 21, 10)
  assert.match(page.text, /картинки 21–30 из 31/)
  assert.match(page.text, /start: 31/)
  await assert.rejects(() => images.folderContactSheet(user, [dir], join(root, 'outside')))
  // 30 копий normal вместе — несколько МБ, а не ~100 МБ оригиналов
  let total = 0
  for (const name of readdirSync(batch).filter(n => n.startsWith('IMG_'))) {
    total += (await images.prepareModelImage(join(batch, name), 'normal')).bytes
  }
  assert.ok(total < 6 * 1024 * 1024, 'итого ' + total)
})

test('не картинка — понятная ошибка', { skip: !ready }, async () => {
  const dir = folders.prepareFolder(user, 'photos')
  await assert.rejects(() => images.prepareModelImage(join(dir, 'batch', 'broken.jpg'), 'normal'), /не похоже|Не удалось/)
})
