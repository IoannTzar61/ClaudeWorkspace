import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

/*
 * Доверенные папки «Обычного чата». Файловые операции идут от root, поэтому любая ошибка
 * в проверке путей — это root-доступ для обычной учётки. Всё пишется только во временную папку.
 */
const root = mkdtempSync(join(tmpdir(), 'cw-test-folders-'))
process.env.WORKSPACE_FOLDERS_ROOT = join(root, 'workspace')
// Лимит в панели 100 000 файлов; в тесте проверяем его механизм на 5000, чтобы не строить огромный архив.
process.env.CW_EXTRACT_MAX_FILES = '5000'
const folders = await import('../server/utils/folders.ts')
const user = { primary: false, username: 'Ivan' }
const admin = { primary: true, username: 'admin' }
const outside = join(root, 'outside')
const area = join(root, 'workspace', 'ivan')

before(() => {
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(outside, 'secret.txt'), 'чужое')
})
after(() => rmSync(root, { recursive: true, force: true }))

test('Учётка: папка создаётся внутри своей области', () => {
  const folder = folders.prepareFolder(user, 'site')
  assert.equal(folder, join(area, 'site'))
  assert.equal(folders.prepareFolder(user, join(area, 'projects/demo')), join(area, 'projects/demo'))
})

test('Учётка: выйти из области через .., абсолютный путь или чужую область нельзя', () => {
  for (const path of ['..', '../other', '../../outside', outside, '/etc', '/', join(root, 'workspace', 'petr')]) {
    assert.throws(() => folders.prepareFolder(user, path), Error, path)
  }
  for (const path of ['', 'a\0b', 'x'.repeat(2000)]) {
    assert.throws(() => folders.prepareFolder(user, path), Error, JSON.stringify(path.slice(0, 10)))
  }
})

test('Учётка: символьная ссылка наружу не даёт доступа', () => {
  symlinkSync(outside, join(area, 'link'))
  assert.throws(() => folders.prepareFolder(user, 'link'))
  assert.throws(() => folders.prepareFolder(user, 'link/sub'))
  const site = join(area, 'site')
  symlinkSync(join(outside, 'secret.txt'), join(site, 'evil.txt'))
  assert.throws(() => folders.folderRead(user, [site], join(site, 'evil.txt')))
  assert.throws(() => folders.folderWrite(user, [site], join(site, 'evil.txt'), 'перезапись'))
  assert.equal(readFileSync(join(outside, 'secret.txt'), 'utf8'), 'чужое')
})

test('Учётка: папка из хранилища вне области не действует', () => {
  assert.throws(() => folders.folderRead(user, [outside], join(outside, 'secret.txt')))
})

test('Учётка: обычная работа внутри выданной папки', () => {
  const site = join(area, 'site')
  folders.folderWrite(user, [site], join(site, 'index.html'), '<h1>ok</h1>')
  assert.match(folders.folderRead(user, [site], join(site, 'index.html')), /ok/)
  folders.folderEdit(user, [site], join(site, 'index.html'), 'ok', 'готово')
  assert.match(readFileSync(join(site, 'index.html'), 'utf8'), /готово/)
  folders.folderMove(user, [site], join(site, 'index.html'), join(site, 'main.html'))
  folders.folderDelete(user, [site], join(site, 'main.html'))
  assert.equal(existsSync(join(site, 'main.html')), false)
  assert.throws(() => folders.folderRead(user, [site], join(site, '../../../outside/secret.txt')))
})

test('Главная учётка: файлы панели, ядро и псевдо-ФС не выдаются', () => {
  for (const path of [
    '/', '/opt/claude-workspace', '/opt/claude-workspace/app', '/etc/claude-workspace', '/var/lib/claude-workspace',
    '/boot', '/proc', '/sys', '/dev', '/run', '/etc/sysctl.d', '/etc/default/grub', 'var/www',
  ]) assert.throws(() => folders.prepareFolder(admin, path), Error, path)
  assert.equal(folders.prepareFolder(admin, '/opt/claude-workspace/skills'), '/opt/claude-workspace/skills')
  assert.equal(folders.prepareFolder(admin, outside), outside)
})

test('Главная учётка: даже в широкой папке панель и её юниты закрыты', () => {
  assert.throws(() => folders.folderRead(admin, ['/opt'], '/opt/claude-workspace/VERSION'))
  assert.throws(() => folders.folderRead(admin, ['/etc'], '/etc/claude-workspace/app.env'))
  assert.throws(() => folders.folderRead(admin, ['/etc'], '/etc/systemd/system/claude-workspace.service'))
})

test('Главная учётка: пароли и ключи — только через Shell', () => {
  mkdirSync(join(outside, '.ssh'), { recursive: true })
  writeFileSync(join(outside, '.ssh', 'id_ed25519'), 'ключ')
  writeFileSync(join(outside, 'site.key'), 'ключ')
  assert.throws(() => folders.folderRead(admin, [outside], join(outside, '.ssh', 'id_ed25519')))
  assert.throws(() => folders.folderRead(admin, [outside], join(outside, 'site.key')))
  assert.match(folders.folderRead(admin, [outside], join(outside, 'secret.txt')), /чужое/)
})

/* ---------- v0.9.6: загрузки и архивы ---------- */

const chatId = '0123abcd-0000-4000-8000-000000000000'
const uploadsDir = join(area, 'uploads', '0123abcd')

// Архивы собираем Python из стандартной библиотеки, как и распаковщик (unzip на сервере может не быть).
function makeArchive(kind: 'zip' | 'tgz', path: string, entries: Array<[string, string] | [string, 'symlink', string]>) {
  const script = String.raw`
import sys, json, zipfile, tarfile, io
kind, path, entries = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
if kind == 'zip':
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        for e in entries:
            if len(e) == 3:
                i = zipfile.ZipInfo(e[0]); i.external_attr = (0o120777 << 16); z.writestr(i, e[2])
            else: z.writestr(e[0], e[1])
else:
    with tarfile.open(path, 'w:gz') as t:
        for e in entries:
            i = tarfile.TarInfo(e[0])
            if len(e) == 3: i.type = tarfile.SYMTYPE; i.linkname = e[2]; t.addfile(i)
            else:
                data = e[1].encode(); i.size = len(data); t.addfile(i, io.BytesIO(data))
`
  execFileSync('python3', ['-I', '-c', script, kind, path, JSON.stringify(entries)])
}

test('Загрузка: копия в области учётки, повтор не перезаписывает', async () => {
  const source = join(outside, 'upload.zip')
  makeArchive('zip', source, [['readme.txt', 'привет'], ['src/app.js', 'console.log(1)']])
  const first = await folders.placeUpload(user, chatId, source, 'project.zip')
  assert.equal(first.folder, uploadsDir)
  assert.equal(first.path, join(uploadsDir, 'project.zip'))
  const second = await folders.placeUpload(user, chatId, source, 'project.zip')
  assert.equal(second.path, join(uploadsDir, 'project-1.zip'))
  await assert.rejects(() => folders.placeUpload(admin, chatId, source, 'project.zip'))
  await assert.rejects(() => folders.placeUpload(user, '../../etc', source, 'x.zip'))
  await assert.rejects(() => folders.placeUpload(user, chatId, source, '..'))
})

test('Распаковка zip: рядом с архивом, повторно — в новую папку', async () => {
  const result = await folders.folderExtract(user, [uploadsDir], join(uploadsDir, 'project.zip'))
  assert.match(result, /файлов 2/)
  assert.equal(readFileSync(join(uploadsDir, 'project', 'src', 'app.js'), 'utf8'), 'console.log(1)')
  assert.match(folders.folderRead(user, [uploadsDir], join(uploadsDir, 'project', 'readme.txt')), /привет/)
  await folders.folderExtract(user, [uploadsDir], join(uploadsDir, 'project.zip'))
  assert.ok(existsSync(join(uploadsDir, 'project-1', 'readme.txt')))
})

test('Распаковка: «..», абсолютные пути и ссылки не выходят из папки', async () => {
  const evilZip = join(uploadsDir, 'evil.zip')
  makeArchive('zip', evilZip, [['../../escape.txt', 'x'], ['/tmp/cw-abs.txt', 'x'], ['ok.txt', 'ok'], ['link', 'symlink', '/etc/passwd']])
  const zipResult = await folders.folderExtract(user, [uploadsDir], evilZip)
  assert.match(zipResult, /пропущено/)
  const evilTgz = join(uploadsDir, 'evil.tar.gz')
  makeArchive('tgz', evilTgz, [['pw', 'symlink', '/etc/passwd'], ['../../../escape2.txt', 'x'], ['good.txt', 'g']])
  await folders.folderExtract(user, [uploadsDir], evilTgz)
  for (const path of [join(area, 'escape.txt'), join(uploadsDir, 'escape.txt'), join(area, 'escape2.txt'),
    join(root, 'escape2.txt'), join(uploadsDir, 'evil', 'link'), join(uploadsDir, 'evil-1', 'pw')]) {
    assert.equal(existsSync(path), false, path)
  }
  assert.ok(existsSync(join(uploadsDir, 'evil', 'ok.txt')))
  assert.ok(existsSync(join(uploadsDir, 'evil', 'tmp', 'cw-abs.txt')))
  assert.ok(existsSync(join(uploadsDir, 'evil-1', 'good.txt')))
})

test('Распаковка: лимит числа файлов, мусор, чужие пути', async () => {
  const many = join(uploadsDir, 'many.zip')
  makeArchive('zip', many, Array.from({ length: 5001 }, (_, i) => [`f${i}.txt`, ''] as [string, string]))
  await assert.rejects(folders.folderExtract(user, [uploadsDir], many), /больше 5000/)
  assert.equal(existsSync(join(uploadsDir, 'many')), false)
  writeFileSync(join(uploadsDir, 'junk.zip'), 'это не архив')
  await assert.rejects(folders.folderExtract(user, [uploadsDir], join(uploadsDir, 'junk.zip')), /не поддерживается/)
  await assert.rejects(folders.folderExtract(user, [uploadsDir], join(outside, 'upload.zip')))
  await assert.rejects(folders.folderExtract(user, [uploadsDir], join(uploadsDir, 'project.zip'), outside + '/x'))
  await assert.rejects(folders.folderExtract(user, [uploadsDir], join(uploadsDir, 'project.zip'), join(uploadsDir, 'project')), /существует/)
})
