import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/*
 * v0.9.6: FolderPack, просмотр картинок, 7-Zip и FolderConvert. Проверки песочницы (nobody, без сети)
 * идут только от root и при установленных программах — иначе пропускаются.
 */
const root = mkdtempSync(join(tmpdir(), 'cw-test-files-'))
process.env.WORKSPACE_FOLDERS_ROOT = join(root, 'workspace')
const folders = await import('../server/utils/folders.ts')
const tools = await import('../server/utils/file-tools.ts')
const user = { primary: false, username: 'Olga' }
const area = join(root, 'workspace', 'olga')
const outside = join(root, 'outside')
after(() => rmSync(root, { recursive: true, force: true }))

function has(...commands: string[]) {
  return commands.every((command) => {
    try { execFileSync('sh', ['-c', 'command -v ' + command], { stdio: 'ignore' }); return true } catch { return false }
  })
}
const isRoot = process.getuid?.() === 0
const sandboxReady = isRoot && has('unshare', 'setpriv', 'prlimit')

function work(name: string) {
  const folder = folders.prepareFolder(user, name)
  return folder
}

test('FolderPack: zip без ссылок наружу, архив только внутри разрешённых', async () => {
  const dir = work('pack')
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(outside, 'secret.txt'), 'чужое')
  mkdirSync(join(dir, 'src', 'sub'), { recursive: true })
  writeFileSync(join(dir, 'src', 'a.txt'), 'A')
  writeFileSync(join(dir, 'src', 'sub', 'b.txt'), 'B')
  symlinkSync(join(outside, 'secret.txt'), join(dir, 'src', 'evil.txt'))
  symlinkSync(outside, join(dir, 'src', 'evil-dir'))
  const reply = await folders.folderPack(user, [dir], [join(dir, 'src')], join(dir, 'out.zip'))
  assert.match(reply, /файлов 2/)
  const names = execFileSync('python3', ['-I', '-c', 'import sys,zipfile;print("\\n".join(zipfile.ZipFile(sys.argv[1]).namelist()))',
    join(dir, 'out.zip')], { encoding: 'utf8' }).trim().split('\n').sort()
  assert.deepEqual(names, ['src/a.txt', 'src/sub/b.txt'])
  await assert.rejects(() => folders.folderPack(user, [dir], [join(dir, 'src')], join(dir, 'out.zip')), /уже есть/)
  await assert.rejects(() => folders.folderPack(user, [dir], [join(dir, 'src')], join(outside, 'x.zip')))
  await assert.rejects(() => folders.folderPack(user, [dir], [outside], join(dir, 'y.zip')))
  await assert.rejects(() => folders.folderPack(user, [dir], [join(dir, 'src')], join(dir, 'z.rar')), /zip/)
  const tgz = await folders.folderPack(user, [dir], [join(dir, 'src', 'a.txt')], join(dir, 'one.tar.gz'))
  assert.match(tgz, /файлов 1/)
})

test('FolderRead: картинка отдаётся изображением, подделка — ошибкой', () => {
  const dir = work('img')
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b10000000049454e44ae426082', 'hex')
  writeFileSync(join(dir, 'dot.png'), png)
  writeFileSync(join(dir, 'fake.png'), 'not an image')
  writeFileSync(join(dir, 'note.txt'), 'text')
  assert.equal(folders.folderImage(user, [dir], join(dir, 'dot.png'))?.mime, 'image/png')
  assert.throws(() => folders.folderImage(user, [dir], join(dir, 'fake.png')), /не похоже/)
  assert.equal(folders.folderImage(user, [dir], join(dir, 'note.txt')), undefined)
})

test('7-Zip: 7z и зашифрованный архив, ссылки пропускаются', { skip: !(sandboxReady && has('7z')) }, async () => {
  const dir = work('arch')
  const src = mkdtempSync(join(tmpdir(), 'cw-7z-src-'))
  try {
    writeFileSync(join(src, 'doc.txt'), 'внутри 7z')
    symlinkSync('/etc/passwd', join(src, 'passwd-link'))
    execFileSync('7z', ['a', '-snl', '-bd', '-bso0', join(dir, 'plain.7z'), join(src, 'doc.txt'), join(src, 'passwd-link')])
    execFileSync('7z', ['a', '-bd', '-bso0', '-pSecret1', '-mhe=on', join(dir, 'locked.7z'), join(src, 'doc.txt')])
  } finally {
    rmSync(src, { recursive: true, force: true })
  }
  const reply = await folders.folderExtract(user, [dir], join(dir, 'plain.7z'))
  assert.match(reply, /7-Zip/)
  assert.equal(readFileSync(join(dir, 'plain', 'doc.txt'), 'utf8'), 'внутри 7z')
  assert.equal(existsSync(join(dir, 'plain', 'passwd-link')), false)
  assert.equal(lstatSync(join(dir, 'plain', 'doc.txt')).uid, 0)
  await assert.rejects(() => folders.folderExtract(user, [dir], join(dir, 'locked.7z')), /зашифрован|пароль/)
  await assert.rejects(() => folders.folderExtract(user, [dir], join(dir, 'locked.7z'), undefined, 'wrong'), /пароль/)
  await folders.folderExtract(user, [dir], join(dir, 'locked.7z'), join(dir, 'opened'), 'Secret1')
  assert.equal(readFileSync(join(dir, 'opened', 'doc.txt'), 'utf8'), 'внутри 7z')
})

test('FolderConvert: документы, текст и звук в песочнице', { skip: !(sandboxReady && has('pandoc', 'soffice', 'ffmpeg', 'pdftotext')) }, async () => {
  const dir = work('conv')
  writeFileSync(join(dir, 'note.md'), '# Заголовок\n\nПривет, **мир**.\n')
  const docx = await tools.folderConvert(user, [dir], join(dir, 'note.md'), { action: 'convert', to: 'docx' })
  assert.match(docx, /note\.docx/)
  const text = await tools.folderConvert(user, [dir], join(dir, 'note.docx'), { action: 'text' })
  assert.match(text, /Привет, мир/)
  const pdf = await tools.folderConvert(user, [dir], join(dir, 'note.docx'), { action: 'convert', to: 'pdf' })
  assert.match(pdf, /note\.pdf/)
  const fromPdf = await tools.folderConvert(user, [dir], join(dir, 'note.pdf'), { action: 'text' })
  assert.match(fromPdf, /Привет/)
  // Повторный вывод не перезаписывает файл, а берёт свободное имя.
  const again = await tools.folderConvert(user, [dir], join(dir, 'note.md'), { action: 'convert', to: 'docx' })
  assert.match(again, /note-1\.docx/)
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', join(dir, 'tone.wav')])
  const mp3 = await tools.folderConvert(user, [dir], join(dir, 'tone.wav'), { action: 'convert', to: 'mp3' })
  assert.match(mp3, /tone\.mp3/)
  const info = await tools.folderConvert(user, [dir], join(dir, 'tone.mp3'), { action: 'info' })
  assert.match(info, /mp3/)
  await assert.rejects(() => tools.folderConvert(user, [dir], join(dir, 'tone.wav'), { action: 'text' }), /Whisper/)
  await assert.rejects(() => tools.folderConvert(user, [dir], '/etc/passwd', { action: 'text' }))
  assert.equal(readdirSync('/var/tmp').filter(name => name.startsWith('cw-file-')).length, 0)
})
