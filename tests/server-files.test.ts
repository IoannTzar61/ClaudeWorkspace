import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

/*
 * v0.9.7, «Файл с сервера». Файлы копирует панель от root, поэтому главное — что учётка не достанет
 * чужое: «..», ссылки наружу (на файл и на промежуточную папку), чужие вложения. Всё во временной папке.
 */
const root = mkdtempSync(join(tmpdir(), 'cw-test-server-files-'))
process.env.WORKSPACE_FOLDERS_ROOT = join(root, 'workspace')
process.env.STATE_DIRECTORY = join(root, 'state')
process.env.WORKSPACE_DB_PATH = join(root, 'state', 'workspace.sqlite')
const files = await import('../server/utils/server-files.ts')
const { getDatabase } = await import('../server/utils/database.ts')
after(() => rmSync(root, { recursive: true, force: true }))

const ivan = { primary: false, username: 'Ivan' }
const area = join(root, 'workspace', 'ivan')
const outside = join(root, 'outside')
mkdirSync(join(area, 'docs'), { recursive: true })
mkdirSync(outside, { recursive: true })
writeFileSync(join(area, 'docs', 'отчёт.txt'), 'мой отчёт')
writeFileSync(join(area, '.hidden'), 'скрытый')
writeFileSync(join(outside, 'secret.txt'), 'чужое')
symlinkSync(join(outside, 'secret.txt'), join(area, 'link.txt'))
symlinkSync(outside, join(area, 'outdir'))

const db = getDatabase()
const now = new Date().toISOString()
function addUser(name: string) {
  const id = randomUUID()
  db.prepare(`INSERT INTO users (id, username, display_name, password_hash, role, permissions, created_at, updated_at)
    VALUES (?, ?, ?, 'x', 'user', '{}', ?, ?)`).run(id, name, name, now, now)
  return id
}
function addChat(userId: string, title: string) {
  const id = randomUUID()
  db.prepare('INSERT INTO chats (id, title, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?)').run(id, title, now, now, userId)
  return id
}
const ivanId = addUser('ivan')
const petrId = addUser('petr')
const ivanChat = addChat(ivanId, 'Чат Ивана')
const petrChat = addChat(petrId, 'Чат Петра')

/** Отправленное вложение: файл на диске и строка с message_id. */
function sentAttachment(chatId: string, name: string, data: string, createdAt = now) {
  const id = randomUUID()
  const directory = join(root, 'state', 'uploads', chatId)
  mkdirSync(directory, { recursive: true })
  const path = join(directory, id.slice(0, 8) + '-' + name)
  writeFileSync(path, data)
  db.prepare(`INSERT INTO attachments (id, chat_id, message_id, direction, name, mime, size, path, created_at)
    VALUES (?, ?, ?, 'in', ?, 'text/plain', ?, ?, ?)`).run(id, chatId, randomUUID(), name, Buffer.byteLength(data), path, createdAt)
  return { id, path }
}

test('Папка учётки: видны файлы и папки, скрытые файлы и ссылки — нет', () => {
  const top = files.areaListing(ivan, '')
  assert.equal(top.root, area)
  assert.deepEqual(top.entries.map(entry => entry.name), ['docs'])
  const docs = files.areaListing(ivan, 'docs')
  assert.equal(docs.path, 'docs')
  assert.deepEqual(docs.entries.map(entry => [entry.path, entry.dir, entry.size]), [['docs/отчёт.txt', false, Buffer.byteLength('мой отчёт')]])
})

test('Папка учётки: выйти через «..» или ссылку на папку нельзя', () => {
  for (const path of ['..', '../..', 'docs/../..', 'outdir', 'a\0b']) {
    assert.throws(() => files.areaListing(ivan, path), undefined, path)
  }
  // Папки ещё нет — пустой список, а не ошибка.
  assert.deepEqual(files.areaListing({ primary: false, username: 'nobody' }, '').entries, [])
})

test('Папка учётки, подменённая ссылкой наружу, не открывается', async () => {
  symlinkSync(outside, join(root, 'workspace', 'evil'))
  const evil = { primary: false, username: 'evil' }
  assert.deepEqual(files.areaListing(evil, '').entries, [])
  await assert.rejects(() => files.attachAreaFile(evil, ivanChat, 'secret.txt'))
})

test('Файл из папки становится копией-вложением чата', async () => {
  const attachment = await files.attachAreaFile(ivan, ivanChat, 'docs/отчёт.txt')
  assert.equal(attachment.name, 'отчёт.txt')
  assert.equal(attachment.messageId, null)
  const row = db.prepare('SELECT path FROM attachments WHERE id = ?').get(attachment.id) as { path: string }
  assert.equal(readFileSync(row.path, 'utf8'), 'мой отчёт')
  // Копия, а не ссылка: правка исходника в папке не меняет вложение.
  assert.notEqual(statSync(row.path).ino, statSync(join(area, 'docs', 'отчёт.txt')).ino)
})

test('Файл из папки: ссылка на чужой файл и путь через ссылку на папку не прикладываются', async () => {
  for (const path of ['link.txt', 'outdir/secret.txt', '../outside/secret.txt', '', 'docs', '.hidden/../../outside/secret.txt']) {
    await assert.rejects(() => files.attachAreaFile(ivan, ivanChat, path), undefined, path)
  }
  const leaked = db.prepare("SELECT count(*) AS n FROM attachments WHERE name = 'secret.txt'").get() as { n: number }
  assert.equal(leaked.n, 0)
})

test('Прошлые вложения: только свои, свежие сначала, повторы одного файла — один раз', () => {
  sentAttachment(ivanChat, 'old.txt', 'один', '2026-12-01T10:00:00.000Z')
  sentAttachment(ivanChat, 'new.txt', 'два', '2026-12-10T10:00:00.000Z')
  sentAttachment(ivanChat, 'new.txt', 'два', '2026-12-09T10:00:00.000Z')
  sentAttachment(petrChat, 'petr.txt', 'чужое')
  const list = files.recentFiles(ivanId)
  assert.deepEqual(list.map(file => file.name), ['new.txt', 'old.txt'])
  assert.equal(list[0]!.chatTitle, 'Чат Ивана')
})

test('Прошлое вложение прикладывается заново ссылкой; чужое — нельзя', async () => {
  const mine = sentAttachment(ivanChat, 'архив.zip', 'данные архива')
  const attachment = await files.attachStoredFile(ivanId, ivanChat, mine.id)
  const row = db.prepare('SELECT path, message_id FROM attachments WHERE id = ?').get(attachment.id) as { path: string; message_id: string | null }
  assert.equal(row.message_id, null)
  assert.equal(readFileSync(row.path, 'utf8'), 'данные архива')
  assert.equal(statSync(row.path).ino, statSync(mine.path).ino)
  // Удаление нового вложения не трогает старое.
  rmSync(row.path)
  assert.equal(readFileSync(mine.path, 'utf8'), 'данные архива')

  const theirs = sentAttachment(petrChat, 'petr.zip', 'чужое')
  await assert.rejects(() => files.attachStoredFile(ivanId, ivanChat, theirs.id))
  await assert.rejects(() => files.attachStoredFile(ivanId, ivanChat, '../../etc/passwd'))
})
