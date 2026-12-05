import { stdin, stderr, stdout } from 'node:process'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { Algorithm, hash } from '@node-rs/argon2'

const MAX_BYTES = 512

async function readPassword() {
  if (stdin.isTTY) {
    const muted = new Writable({ write(_chunk, _encoding, callback) { callback() } })
    const input = createInterface({ input: stdin, output: muted, terminal: true, historySize: 0 })
    stderr.write('Пароль Claude Workspace (ввод скрыт): ')
    try {
      return await new Promise((resolve, reject) => {
        input.once('SIGINT', () => reject(new Error('Ввод отменён.')))
        input.once('close', () => reject(new Error('Пароль не введён.')))
        input.question('', resolve)
      })
    }
    finally {
      input.close()
      stderr.write('\n')
    }
  }

  const chunks = []
  let bytes = 0
  for await (const chunk of stdin) {
    bytes += chunk.byteLength
    if (bytes > MAX_BYTES + 2) throw new Error('Пароль слишком длинный.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '')
}

try {
  const password = await readPassword()
  if (password.length < 12 || Buffer.byteLength(password) > MAX_BYTES || /[\r\n\0]/.test(password)) {
    throw new Error('Введите пароль длиной от 12 символов и до 512 байт, без перевода строки.')
  }
  const encoded = await hash(password, {
    algorithm: Algorithm.Argon2id,
    memoryCost: 65_536,
    timeCost: 3,
    parallelism: 1,
    outputLen: 32,
  })
  stdout.write(encoded + '\n')
}
catch (error) {
  stderr.write((error instanceof Error ? error.message : 'Не удалось создать хеш пароля.') + '\n')
  process.exitCode = 1
}
