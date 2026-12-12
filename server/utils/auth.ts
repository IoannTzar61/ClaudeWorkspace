import { createHash, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { verify } from '@node-rs/argon2'
import {
  createError,
  deleteCookie,
  getCookie,
  getRequestHeader,
  getRequestURL,
  setCookie,
  setResponseHeader,
  type H3Event,
} from 'h3'
import { getDatabase } from './database'
import { stopRunsOfSession } from './active-runs'
import { findUserRow, getUser, hashPassword, markLogin, usersExist, type User } from './users'
import { createPrimaryAdmin, setupKeyValid, setupPending } from './instance'

const sessionLifetime = 12 * 60 * 60
const loginWindow = 60_000
const maxAttemptsPerAddress = 8
const maxFailuresTotal = 60
const passwordMaxBytes = 512
const tokenPattern = /^[A-Za-z0-9_-]{43}$/
const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])
const loopbackPeers = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
// Хеш для проверки несуществующего логина: время ответа не выдаёт, есть ли такая учётка.
let dummyHash: Promise<string> | undefined

// Попытки входа считаются по адресу клиента. Адрес берём из X-Forwarded-For, только если запрос
// пришёл от своего Nginx на 127.0.0.1 (он перезаписывает заголовок, а не дописывает).
const attemptsByAddress = new Map<string, { count: number; until: number }>()
let failures = 0
let failuresUntil = 0

export type SessionUser = { tokenHash: string; user: User }

export function expectedOrigin(event: H3Event) {
  const configured = process.env.WORKSPACE_ORIGIN?.trim()
  if (!configured && process.env.NODE_ENV === 'production') return null

  try {
    const url = configured
      ? new URL(configured)
      : getRequestURL(event, { xForwardedHost: false, xForwardedProto: false })

    if (configured && (url.username || url.password || url.pathname !== '/' || url.search || url.hash)) {
      return null
    }
    if (!configured && !loopback.has(url.hostname)) return null
    if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback.has(url.hostname))) {
      return url.origin
    }
  }
  catch {
    return null
  }
  return null
}

function authSettings(event: H3Event) {
  const origin = expectedOrigin(event)
  if (!origin || !usersExist()) return null
  const secure = origin.startsWith('https:')
  return { secure, cookie: secure ? '__Host-workspace_session' : 'workspace_session' }
}

export function assertSameOrigin(event: H3Event) {
  const origin = expectedOrigin(event)
  if (!origin || getRequestHeader(event, 'origin') !== origin) {
    throw createError({ statusCode: 403, statusMessage: 'Request origin rejected' })
  }
}

function digestToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

function cookieDigest(event: H3Event, settings: NonNullable<ReturnType<typeof authSettings>>) {
  const token = getCookie(event, settings.cookie)
  return token && tokenPattern.test(token) ? digestToken(token) : null
}

/** Сессия жива, а её учётка существует и не отключена. */
export function sessionIsActive(tokenHash: string) {
  return Boolean(getDatabase().prepare(`
    SELECT 1 FROM auth_sessions JOIN users ON users.id = auth_sessions.user_id
    WHERE token_hash = ? AND expires_at > ? AND users.disabled = 0
  `).get(tokenHash, Date.now()))
}

function sessionUser(tokenHash: string | null): User | undefined {
  if (!tokenHash) return undefined
  const row = getDatabase().prepare('SELECT user_id FROM auth_sessions WHERE token_hash = ? AND expires_at > ?')
    .get(tokenHash, Date.now()) as { user_id: string | null } | undefined
  const user = row?.user_id ? getUser(row.user_id) : undefined
  return user && !user.disabled ? user : undefined
}

export function sessionStatus(event: H3Event) {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const settings = authSettings(event)
  const user = settings ? sessionUser(cookieDigest(event, settings)) : undefined
  return {
    authenticated: Boolean(user),
    ready: settings !== null,
    // Учёток нет, но установщик выдал одноразовую ссылку: показываем создание администратора.
    setup: settings === null && expectedOrigin(event) !== null && setupPending(),
    ...(user ? { user } : {}),
  }
}

/** Первый вход: по ключу из ссылки установщика создаёт главную учётку admin и сразу входит. */
export async function setupAdmin(event: H3Event) {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const origin = expectedOrigin(event)
  if (!origin) throw createError({ statusCode: 503, statusMessage: 'Workspace origin is not configured' })
  assertSameOrigin(event)
  const body = await readWorkspaceJson(event, 4096)
  const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {}
  countLoginAttempt(event)
  if (!setupPending()) throw createError({ statusCode: 409, message: 'Администратор уже создан. Войдите со своим паролем.' })
  if (!setupKeyValid(record.key)) {
    failures += 1
    throw createError({ statusCode: 403, message: 'Ключ из ссылки не подходит. Откройте ссылку, которую вывел установщик.' })
  }
  const password = record.password
  if (typeof password !== 'string' || [...password].length < 12 || Buffer.byteLength(password) > passwordMaxBytes) {
    throw createError({ statusCode: 400, message: 'Пароль: от 12 символов.' })
  }
  const id = createPrimaryAdmin(await hashPassword(password))
  const settings = authSettings(event)
  if (!settings) throw createError({ statusCode: 500, message: 'Учётка создана, но войти не удалось. Обновите страницу.' })
  attemptsByAddress.delete(clientAddress(event))
  issueSession(event, settings, id)
  markLogin(id)
  return { authenticated: true }
}

/** Проверяет вход и возвращает сессию с учёткой. */
export function requireUser(event: H3Event): SessionUser {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const settings = authSettings(event)
  const tokenHash = settings ? cookieDigest(event, settings) : null
  const user = sessionUser(tokenHash)
  if (!tokenHash || !user) {
    throw createError({ statusCode: 401, statusMessage: 'Authentication required' })
  }
  return { tokenHash, user }
}

/** Совместимость: только проверка входа, возвращает хеш токена сессии. */
export function requireSession(event: H3Event) {
  return requireUser(event).tokenHash
}

export function requireAdmin(event: H3Event): SessionUser {
  const session = requireUser(event)
  if (session.user.role !== 'admin') {
    throw createError({ statusCode: 403, message: 'Доступно только администратору.' })
  }
  return session
}

/** Право на вкладку или функцию; у администратора есть все права. */
export function requirePermission(event: H3Event, key: 'usage' | 'server'): SessionUser {
  const session = requireUser(event)
  if (session.user.role !== 'admin' && !session.user.permissions[key]) {
    throw createError({ statusCode: 403, message: 'Недоступно для вашей учётной записи.' })
  }
  return session
}

export async function readWorkspaceJson(event: H3Event, byteLimit: number): Promise<unknown> {
  const mediaType = getRequestHeader(event, 'content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (mediaType !== 'application/json') {
    throw createError({ statusCode: 415, statusMessage: 'Expected application/json' })
  }
  if (Number(getRequestHeader(event, 'content-length')) > byteLimit) {
    throw createError({ statusCode: 413, statusMessage: 'Request body too large' })
  }

  const request = event.node.req
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > byteLimit) {
      request.resume()
      throw createError({ statusCode: 413, statusMessage: 'Request body too large' })
    }
    chunks.push(buffer)
  }

  try {
    return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'))
  }
  catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid JSON' })
  }
}

export function clientAddress(event: H3Event): string {
  const peer = event.node.req.socket.remoteAddress ?? ''
  if (loopbackPeers.has(peer)) {
    const forwarded = getRequestHeader(event, 'x-forwarded-for')?.split(',')[0]?.trim() ?? ''
    if (isIP(forwarded)) return forwarded
  }
  return peer || 'unknown'
}

function tooMany(event: H3Event, until: number) {
  setResponseHeader(event, 'Retry-After', Math.max(1, Math.ceil((until - Date.now()) / 1000)))
  throw createError({ statusCode: 429, message: 'Слишком много попыток входа. Подождите минуту.' })
}

function countLoginAttempt(event: H3Event) {
  const now = Date.now()
  if (attemptsByAddress.size > 5000) {
    for (const [key, value] of attemptsByAddress) if (value.until <= now) attemptsByAddress.delete(key)
  }
  if (now >= failuresUntil) { failures = 0; failuresUntil = now + loginWindow }
  if (failures >= maxFailuresTotal) tooMany(event, failuresUntil)
  const address = clientAddress(event)
  let bucket = attemptsByAddress.get(address)
  if (!bucket || bucket.until <= now) {
    bucket = { count: 0, until: now + loginWindow }
    attemptsByAddress.set(address, bucket)
  }
  if (bucket.count >= maxAttemptsPerAddress) tooMany(event, bucket.until)
  bucket.count += 1
}

/** Проверка пароля учётки (для входа и подтверждения смены пароля). */
export async function verifyPassword(passwordHash: string | undefined, password: string): Promise<boolean> {
  try {
    if (!passwordHash) {
      dummyHash ??= hashPassword(randomBytes(16).toString('hex'))
      await verify(await dummyHash, password)
      return false
    }
    return await verify(passwordHash, password)
  }
  catch {
    return false
  }
}

function issueSession(event: H3Event, settings: NonNullable<ReturnType<typeof authSettings>>, userId: string) {
  const now = Date.now()
  const database = getDatabase()
  database.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now)
  const token = randomBytes(32).toString('base64url')
  const prior = cookieDigest(event, settings)
  if (prior) database.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(prior)
  const tokenHash = digestToken(token)
  database.prepare('INSERT INTO auth_sessions (token_hash, expires_at, user_id) VALUES (?, ?, ?)').run(
    tokenHash, now + sessionLifetime * 1000, userId,
  )
  setCookie(event, settings.cookie, token, {
    httpOnly: true,
    secure: settings.secure,
    sameSite: 'strict',
    path: '/',
    maxAge: sessionLifetime,
  })
  return tokenHash
}

export async function login(event: H3Event) {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const settings = authSettings(event)
  if (!settings) throw createError({ statusCode: 503, statusMessage: 'Workspace sign-in is not configured' })
  assertSameOrigin(event)

  const body = await readWorkspaceJson(event, 4096)
  const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {}
  const password = record.password
  // Пустой логин — главная учётка «admin», как было до появления нескольких пользователей.
  const username = typeof record.username === 'string' && record.username.trim() ? record.username.trim() : 'admin'
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > passwordMaxBytes || username.length > 64) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid password input' })
  }
  countLoginAttempt(event)

  const row = findUserRow(username)
  const valid = await verifyPassword(row?.password_hash, password)
  if (!valid || !row || row.disabled) {
    failures += 1
    throw createError({ statusCode: 401, message: 'Неверный логин или пароль.' })
  }
  attemptsByAddress.delete(clientAddress(event))
  issueSession(event, settings, row.id)
  markLogin(row.id)
  return { authenticated: true }
}

export function logout(event: H3Event) {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  assertSameOrigin(event)
  const settings = authSettings(event)
  if (settings) {
    const tokenHash = cookieDigest(event, settings)
    if (tokenHash) {
      getDatabase().prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash)
      // Выход останавливает ответы, запущенные из этой сессии.
      stopRunsOfSession(tokenHash)
    }
    deleteCookie(event, settings.cookie, {
      httpOnly: true, secure: settings.secure, sameSite: 'strict', path: '/',
    })
  }
  return { ok: true }
}
