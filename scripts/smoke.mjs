import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const origin = process.env.SMOKE_ORIGIN || 'http://127.0.0.1:8080'
const databasePath = process.env.SMOKE_DB_PATH
if (!databasePath) throw new Error('SMOKE_DB_PATH is required for removing the test chat')
const password = (await Array.fromAsync(process.stdin)).map(chunk => chunk.toString()).join('').trim()
const message = 'Проверка потока ' + randomUUID()
let cookie = ''
let chatId

function request(path, options = {}) {
  const headers = {
    ...(options.method ? { Origin: origin } : {}),
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
    ...options.headers,
  }
  return fetch(origin + path, { ...options, headers, signal: AbortSignal.timeout(15_000) })
}

try {
  const page = await request('/')
  assert.equal(page.status, 200)
  assert.match(await page.text(), /Claude Workspace/)
  const initial = await (await request('/api/auth/session')).json()
  assert.deepEqual(initial, { authenticated: false, ready: true })
  assert.equal((await request('/api/chats')).status, 401)
  assert.equal((await request('/api/auth/login', {
    method: 'POST', headers: { Origin: 'https://other.invalid' }, body: JSON.stringify({ password }),
  })).status, 403)
  assert.equal((await request('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ password: randomUUID() }),
  })).status, 401)
  const login = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) })
  assert.equal(login.status, 200)
  const setCookie = login.headers.get('set-cookie')
  assert.match(setCookie, /HttpOnly/i)
  assert.match(setCookie, /SameSite=Strict/i)
  cookie = setCookie.split(';', 1)[0]
  const status = await (await request('/api/status')).json()
  assert.deepEqual(status, { ready: true, mode: 'demo' })

  const created = await request('/api/chats', { method: 'POST' })
  assert.equal(created.status, 201)
  chatId = (await created.json()).chat.id
  const path = '/api/chats/' + chatId
  const stream = await request(path + '/messages', { method: 'POST', body: JSON.stringify({ content: message }) })
  assert.equal(stream.status, 200)
  assert.match(stream.headers.get('content-type'), /x-ndjson/)

  let buffer = ''
  const events = []
  const decoder = new TextDecoder()
  let reads = 0
  for await (const part of stream.body) {
    reads += 1
    buffer += decoder.decode(part, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()
    events.push(...lines.filter(Boolean).map(line => JSON.parse(line)))
  }
  assert.ok(reads > 1)
  assert.ok(events.some(event => event.type === 'delta'))
  assert.equal(events.at(-1).type, 'done')
  const history = await (await request(path)).json()
  assert.deepEqual(history.messages.map(item => item.role), ['user', 'assistant'])
  assert.equal(history.messages[0].content, message)
  assert.ok(history.messages[1].content.includes(message))
  assert.ok((await (await request('/api/chats')).json()).chats.some(chat => chat.id === chatId))

  assert.equal((await request('/api/auth/logout', { method: 'POST' })).status, 200)
  assert.equal((await request('/api/chats')).status, 401)
  console.log('OK: Nginx, вход, Origin, cookies, поток NDJSON, история SQLite, отзыв сессии')
} finally {
  if (cookie) await request('/api/auth/logout', { method: 'POST' }).catch(() => {})
  if (chatId) {
    const db = new DatabaseSync(databasePath)
    try {
      db.exec('PRAGMA foreign_keys = ON;')
      db.prepare('DELETE FROM chats WHERE id = ?').run(chatId)
    } finally {
      db.close()
    }
  }
}
