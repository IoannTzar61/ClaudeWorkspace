import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/*
 * v0.9.8: конвейер архивов. Архив распаковывается сервером, мусор macOS отбрасывается, HEIC переводится в JPEG,
 * модель получает опись и обзорные листы. Проверки с песочницей — только от root и при установленных программах.
 */
const root = mkdtempSync(join(tmpdir(), 'cw-test-archive-'))
process.env.WORKSPACE_FOLDERS_ROOT = join(root, 'workspace')
process.env.CW_IMAGE_CACHE = join(root, 'cache')
const stage = mkdtempSync('/var/tmp/cw-test-stage-')
chmodSync(stage, 0o711)
process.env.CW_FILE_STAGE = stage
const pipeline = await import('../server/utils/archive-pipeline.ts')
const user = { primary: false, username: 'Olga' }
const chatId = '11111111-2222-4333-8444-555555555555'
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
const heifReady = ready && has('heif-convert', 'heif-enc')

/** zip: 50 фото в папке, мусор macOS, текст, вложенный архив и (если можно) одно «HEIC» (HEIF-контейнер, AV1). */
const makeScript = String.raw`
import sys, os, io, zipfile
from PIL import Image
out, heic = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w') as z:
    for i in range(50):
        b = io.BytesIO(); Image.new('RGB', (2000, 1500), (i * 5, 90, 160)).save(b, 'JPEG', quality=80)
        z.writestr('Дело/IMG_%04d.jpg' % (i + 1), b.getvalue())
        z.writestr('__MACOSX/Дело/._IMG_%04d.jpg' % (i + 1), b'\x00\x05\x16\x07junk')
    z.writestr('Дело/.DS_Store', b'junk')
    z.writestr('Дело/опись.txt', 'Лист 1 — заявление\nЛист 2 — объяснение\n')
    z.writestr('Дело/inner.zip', b'PK\x05\x06' + b'\x00' * 18)
    if heic: z.write(heic, 'Дело/IMG_0999.HEIC')
`

function makeArchive(name: string) {
  const dir = mkdtempSync(join(root, 'src-'))
  let heic = ''
  if (heifReady) {
    execFileSync('python3', ['-I', '-c', "from PIL import Image; Image.new('RGB', (1200, 800), 'green').save('" + join(dir, 'p.png') + "')"])
    execFileSync('heif-enc', ['-A', '-q', '50', '-o', join(dir, 'p.heic'), join(dir, 'p.png')], { stdio: 'ignore' })
    heic = join(dir, 'p.heic')
  }
  const archive = join(dir, name)
  execFileSync('python3', ['-I', '-c', makeScript, archive, heic])
  return archive
}

test('архивы узнаются по имени, документы Office — нет', () => {
  for (const name of ['a.zip', 'b.7z', 'c.RAR', 'd.tar.gz', 'e.tgz']) assert.ok(pipeline.isArchiveName(name), name)
  for (const name of ['a.docx', 'b.xlsx', 'c.pdf', 'd.jpg', 'zip']) assert.ok(!pipeline.isArchiveName(name), name)
})

test('путь подготовки — внутри области учётки, чужие id не принимаются', () => {
  const path = pipeline.preparedPath(user, chatId, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
  assert.equal(path, join(root, 'workspace', 'olga', '.cw-prepared', chatId, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'))
  assert.throws(() => pipeline.preparedPath(user, '../../etc', 'x'))
})

test('архив распаковывается, мусор отброшен, есть опись и обзорные листы', { skip: !ready }, async () => {
  const archive = makeArchive('дело.zip')
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-000000000001'
  const stages: string[] = []
  const result = await pipeline.prepareArchive(
    { id, chat_id: chatId, name: 'дело.zip', path: archive, size: 1 },
    user, { budgetBytes: 24 * 1024 * 1024, onStage: text => stages.push(text) },
  )
  const photos = heifReady ? 51 : 50
  assert.ok(result.dir.endsWith(join('.cw-prepared', chatId, id)))
  assert.ok(!existsSync(join(result.dir, 'files', '__MACOSX')), '__MACOSX удалён')
  assert.ok(!existsSync(join(result.dir, 'files', 'Дело', '.DS_Store')), '.DS_Store удалён')
  const images = result.blocks.filter(block => block.type === 'image')
  assert.equal(images.length, 2, '50+ фото — два листа по 48')
  assert.ok(result.blocks.some(block => block.type === 'text' && block.text.includes('Лист 2 — объяснение')), 'текст из архива в сообщении')
  assert.match(result.note, new RegExp(`фото ${photos}`))
  assert.match(result.note, /Служебные файлы macOS\/Windows отброшены: 51/)
  assert.match(result.note, /№49 IMG_0049\.jpg — /)
  assert.match(result.note, /Папка «Дело»:/)
  assert.equal(result.note.split('Папка «Дело»:').length, 2, 'папка в описи — один раз')
  assert.ok(!/№\d+ .*files\/Дело/.test(result.note), 'в строках фото нет повторяющихся путей')
  assert.match(result.note, /вложенный архив, не распакован/)
  assert.ok(existsSync(join(result.dir, 'ОПИСЬ.txt')))
  assert.ok(existsSync(join(result.dir, 'sheets', 'list-2.jpg')))
  assert.ok(stages.some(text => text.startsWith('Распаковываем архив')))
  assert.ok(stages.some(text => text.includes(`Сжимаем фото для модели: ${photos} из ${photos}`)), 'последний этап сжатия показан')
  if (heifReady) {
    assert.ok(existsSync(join(result.dir, 'jpg', 'Дело', 'IMG_0999.jpg')), 'HEIC переведён в JPEG')
    assert.match(result.note, /HEIC 1, переведены в JPEG: 1/)
  }
  pipeline.removePreparedAttachment(chatId, id)
  assert.ok(!existsSync(result.dir), 'удаляется вместе с вложением')
})

test('«Стоп» во время подготовки: ошибка, и папка не остаётся', { skip: !ready }, async () => {
  const archive = makeArchive('stop.zip')
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-000000000002'
  const abort = new AbortController()
  const promise = pipeline.prepareArchive(
    { id, chat_id: chatId, name: 'stop.zip', path: archive, size: 1 },
    user, { budgetBytes: 24 * 1024 * 1024, signal: abort.signal, onStage: (text) => { if (text.startsWith('Сжимаем')) abort.abort() } },
  )
  await assert.rejects(promise)
  assert.ok(!existsSync(pipeline.preparedPath(user, chatId, id)))
})

/** zip без флага UTF-8 в именах: macOS пишет UTF-8, русские архиваторы Windows — cp866. */
const legacyZipScript = String.raw`
import sys, zipfile
out, encoding = sys.argv[1], sys.argv[2]
zipfile.ZipInfo._encodeFilenameFlags = lambda self: (self.filename.encode(encoding), self.flag_bits & ~0x800)
with zipfile.ZipFile(out, 'w') as z:
    z.writestr('АБРОСИМОВА. ОТДЕЛ/заявление.txt', 'текст')
for i in zipfile.ZipFile(out).infolist():
    assert not i.flag_bits & 0x800
`

for (const [encoding, label] of [['utf-8', 'macOS'], ['cp866', 'Windows']] as const) {
  test(`русские имена в zip без флага UTF-8 (${label}) распаковываются правильно`, { skip: !ready }, async () => {
    const dir = mkdtempSync(join(root, 'legacy-'))
    const archive = join(dir, 'a.zip')
    execFileSync('python3', ['-I', '-c', legacyZipScript, archive, encoding])
    const id = encoding === 'utf-8' ? 'aaaaaaaa-bbbb-4ccc-8ddd-000000000004' : 'aaaaaaaa-bbbb-4ccc-8ddd-000000000005'
    const result = await pipeline.prepareArchive({ id, chat_id: chatId, name: 'a.zip', path: archive, size: 1 }, user)
    assert.ok(existsSync(join(result.dir, 'files', 'АБРОСИМОВА. ОТДЕЛ', 'заявление.txt')), 'имя папки и файла не испорчено')
    assert.match(result.note, /Папка «АБРОСИМОВА\. ОТДЕЛ»:/)
    pipeline.removePreparedAttachment(chatId, id)
  })
}

/** Имена в разложенной форме Unicode (NFD), как пишет macOS: «Й» = «И» + U+0306, «Ё» = «Е» + U+0308. */
const nfdName = 'ОТДЕЛ ПОЛИЦИИ АЛЕКСЕЕВСКИЙ, ЁЛКА'
const nfdScript = String.raw`
import sys, zipfile, tarfile, io, unicodedata
out, kind, name = sys.argv[1], sys.argv[2], unicodedata.normalize('NFD', sys.argv[3])
assert name != unicodedata.normalize('NFC', name)
path = name + '/' + unicodedata.normalize('NFD', 'объяснение Й.txt')
if kind == 'zip':
    zipfile.ZipInfo._encodeFilenameFlags = lambda self: (self.filename.encode('utf-8'), self.flag_bits & ~0x800)
    with zipfile.ZipFile(out, 'w') as z: z.writestr(path, 'текст')
else:
    with tarfile.open(out, 'w:gz') as t:
        data = 'текст'.encode(); info = tarfile.TarInfo(path); info.size = len(data); t.addfile(info, io.BytesIO(data))
`

for (const kind of ['zip', 'tar.gz'] as const) {
  test(`имена в NFD (${kind} с macOS) приводятся к NFC`, { skip: !ready }, async () => {
    const dir = mkdtempSync(join(root, 'nfd-'))
    const archive = join(dir, 'a.' + kind)
    execFileSync('python3', ['-I', '-c', nfdScript, archive, kind, nfdName])
    const id = kind === 'zip' ? 'aaaaaaaa-bbbb-4ccc-8ddd-000000000006' : 'aaaaaaaa-bbbb-4ccc-8ddd-000000000007'
    const result = await pipeline.prepareArchive({ id, chat_id: chatId, name: 'a.' + kind, path: archive, size: 1 }, user)
    const nfc = nfdName.normalize('NFC')
    assert.ok(existsSync(join(result.dir, 'files', nfc, 'объяснение Й.txt')), 'путь, набранный в NFC, находится')
    assert.ok(result.note.includes(`Папка «${nfc}»:`), 'в описи имя в NFC')
    assert.ok(!result.note.includes('̆') && !result.note.includes('̈'), 'в описи нет отдельных знаков краткой и умлаута')
    pipeline.removePreparedAttachment(chatId, id)
  })
}

test('имена в NFD через 7-Zip приводятся к NFC', { skip: !(ready && has('7z')) }, async () => {
  const { extractWith7z } = await import('../server/utils/file-tools.ts')
  const dir = mkdtempSync(join(root, 'nfd7z-'))
  const src = join(dir, 'src')
  const nfd = nfdName.normalize('NFD')
  mkdirSync(join(src, nfd), { recursive: true })
  execFileSync('sh', ['-c', 'printf "текст" > "$1"', 'sh', join(src, nfd, 'Й.txt'.normalize('NFD'))])
  execFileSync('7z', ['a', '-bd', '-bso0', '-bsp0', join(dir, 'a.7z'), nfd], { cwd: src })
  const target = join(dir, 'out')
  await extractWith7z(join(dir, 'a.7z'), target, 1024 * 1024 * 1024, 100)
  assert.ok(existsSync(join(target, nfdName.normalize('NFC'), 'Й.txt')), 'папка и файл переименованы в NFC')
})

test('из JPEG вырезаются EXIF/XMP/IPTC, JFIF и ICC остаются', async () => {
  const { stripJpegMetadata } = await import('../server/utils/model-images.ts')
  const segment = (marker: number, body: string) => {
    const data = Buffer.from(body)
    const head = Buffer.from([0xff, marker, 0, 0])
    head.writeUInt16BE(data.length + 2, 2)
    return Buffer.concat([head, data])
  }
  const tail = Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9])
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe0, 'JFIF'), segment(0xe1, 'Exif GPS 55.75'),
    segment(0xe2, 'ICC_PROFILE'), segment(0xed, 'IPTC'), segment(0xfe, 'comment'), segment(0xdb, 'QT'), tail])
  const clean = stripJpegMetadata(jpeg)
  const text = clean.toString('latin1')
  assert.ok(!text.includes('Exif') && !text.includes('IPTC') && !text.includes('comment'))
  assert.ok(text.includes('JFIF') && text.includes('ICC_PROFILE') && text.includes('QT'))
  assert.ok(clean.subarray(-tail.length).equals(tail), 'сжатые данные не тронуты')
  const broken = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff])
  assert.equal(stripJpegMetadata(broken), broken, 'непонятный файл возвращается как есть')
})

test('битый архив — понятная ошибка, папка удалена', { skip: !ready }, async () => {
  const dir = mkdtempSync(join(root, 'bad-'))
  const archive = join(dir, 'bad.zip')
  mkdirSync(dir, { recursive: true })
  execFileSync('sh', ['-c', 'printf "not a zip" > "$1"', 'sh', archive])
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-000000000003'
  await assert.rejects(pipeline.prepareArchive({ id, chat_id: chatId, name: 'bad.zip', path: archive, size: 9 }, user))
  assert.ok(!existsSync(pipeline.preparedPath(user, chatId, id)))
  assert.ok(readFileSync(archive, 'utf8') === 'not a zip', 'исходник не тронут')
})
