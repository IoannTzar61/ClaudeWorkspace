import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/*
 * Доверенные папки «Обычного чата». Файловые операции идут от root, поэтому любая ошибка
 * в проверке путей — это root-доступ для обычной учётки. Всё пишется только во временную папку.
 */
const root = mkdtempSync(join(tmpdir(), 'cw-test-folders-'))
process.env.WORKSPACE_FOLDERS_ROOT = join(root, 'workspace')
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
