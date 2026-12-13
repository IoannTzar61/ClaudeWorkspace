import { randomUUID } from 'node:crypto'
import { hash } from '@node-rs/argon2'
import { createError } from 'h3'
import { getDatabase, primaryAdminId } from './database'
import { removeChatFiles } from './attachments'
import { resetUserFolders } from './folders'

/** Режимы ввода: 'chat' — обычный чат, остальные — режимы работы с проектом и сервером. */
export const allModes = ['chat', 'read', 'edit', 'server', 'auto', 'auto-full'] as const
export type AccessMode = typeof allModes[number]
export const allModels = ['opus', 'sonnet', 'haiku'] as const
export type AccessModel = typeof allModels[number]
export const effortLevels = ['low', 'medium', 'high'] as const
export type EffortLevel = typeof effortLevels[number]

export type Permissions = {
  /** Разрешённые режимы. Без 'chat' пользователь не сможет писать вовсе, поэтому 'chat' есть всегда. */
  modes: AccessMode[]
  /** Разрешённые модели; «Модель: авто» доступна, только если разрешены все. */
  models: AccessModel[]
  /** Максимальная глубина размышлений. */
  maxEffort: EffortLevel
  /** Ответов Claude в сутки, 0 — без ограничения. */
  dailyLimit: number
  /** Видеть лимиты подписки и свой расход. */
  usage: boolean
  /** Видеть вкладку «Сервер» (память, диск). */
  server: boolean
  /**
   * Проверять и ставить обновления панели (последняя версия из репозитория владельца, через cw-update).
   * Выдаёт только главная учётка, по умолчанию выключено; у главной учётки есть всегда.
   */
  update: boolean
}

export type Role = 'admin' | 'user'
export type User = {
  id: string
  username: string
  displayName: string
  role: Role
  permissions: Permissions
  disabled: boolean
  createdAt: string
  lastLoginAt: string | null
  primary: boolean
}

type UserRow = {
  id: string
  username: string
  display_name: string
  password_hash: string
  role: Role
  permissions: string
  disabled: number
  created_at: string
  last_login_at: string | null
}

export const adminPermissions: Permissions = {
  modes: [...allModes], models: [...allModels], maxEffort: 'high', dailyLimit: 0, usage: true, server: true, update: false,
}
/** Безопасные права по умолчанию для новой учётки: только обычный чат. */
export const defaultPermissions: Permissions = {
  modes: ['chat'], models: ['sonnet', 'haiku'], maxEffort: 'medium', dailyLimit: 0, usage: false, server: false, update: false,
}

const usernamePattern = /^[a-z0-9][a-z0-9._-]{1,31}$/i
export const minPasswordLength = 10
const maxPasswordBytes = 512

function normalizePermissions(raw: unknown, base: Permissions = defaultPermissions): Permissions {
  const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T[]) =>
    Array.isArray(value) ? allowed.filter(item => value.includes(item)) : fallback
  const modes = pick(input.modes, allModes, base.modes)
  if (!modes.includes('chat')) modes.unshift('chat')
  const models = pick(input.models, allModels, base.models)
  const maxEffort = effortLevels.includes(input.maxEffort as EffortLevel) ? input.maxEffort as EffortLevel : base.maxEffort
  const limit = Number(input.dailyLimit ?? base.dailyLimit)
  return {
    modes,
    models: models.length ? models : ['haiku'],
    maxEffort,
    dailyLimit: Number.isFinite(limit) ? Math.min(10_000, Math.max(0, Math.round(limit))) : 0,
    usage: typeof input.usage === 'boolean' ? input.usage : base.usage,
    server: typeof input.server === 'boolean' ? input.server : base.server,
    update: typeof input.update === 'boolean' ? input.update : base.update,
  }
}

/** Режимы с доступом к серверу (команды от root). Доступны только главной учётке. */
export const serverModes: readonly AccessMode[] = ['server', 'auto', 'auto-full']
export function isServerMode(mode: string | undefined): boolean {
  return serverModes.includes(mode as AccessMode)
}
/**
 * Только главной учётке: режимы сервера и «Править черновик». Черновик панели один на всех,
 * и его применяет главная учётка от root — чужие правки в нём равны выполнению чужого кода от root.
 */
export function isPrimaryOnlyMode(mode: string | undefined): boolean {
  return isServerMode(mode) || mode === 'edit'
}

function publicUser(row: UserRow): User {
  let stored: unknown = {}
  try { stored = JSON.parse(row.permissions) } catch { /* битые права — значения по умолчанию */ }
  const primary = row.id === primaryAdminId()
  const base = row.role === 'admin' ? adminPermissions : normalizePermissions(stored)
  // Право на обновление хранится отдельно и у администраторов тоже: его выдаёт только главная учётка.
  const update = primary || normalizePermissions(stored).update
  // Доступ к серверу — только у главной учётки, даже если другой администратор отметил его в правах.
  const permissions = primary ? { ...base, update } : { ...base, update, modes: base.modes.filter(mode => !isPrimaryOnlyMode(mode)) }
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    permissions,
    disabled: row.disabled === 1,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    primary,
  }
}

export function findUserRow(username: string): UserRow | undefined {
  if (!usernamePattern.test(username)) return undefined
  return getDatabase().prepare('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined
}

export function getUser(id: string): User | undefined {
  const row = getDatabase().prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined
  return row ? publicUser(row) : undefined
}

export function passwordHashOf(id: string): string | undefined {
  return (getDatabase().prepare('SELECT password_hash FROM users WHERE id = ?').get(id) as { password_hash: string } | undefined)?.password_hash
}

export function listUsers(): User[] {
  return (getDatabase().prepare('SELECT * FROM users ORDER BY role, created_at').all() as unknown as UserRow[]).map(publicUser)
}

export function usersExist(): boolean {
  return Boolean(getDatabase().prepare('SELECT 1 FROM users WHERE disabled = 0 LIMIT 1').get())
}

export function markLogin(id: string) {
  getDatabase().prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), id)
}

export function requirePassword(input: unknown, field = 'Пароль'): string {
  if (typeof input !== 'string' || input.length < minPasswordLength || Buffer.byteLength(input) > maxPasswordBytes
    || /[\r\n\0]/.test(input)) {
    throw createError({ statusCode: 400, message: `${field}: от ${minPasswordLength} символов, в одну строку.` })
  }
  return input
}

export function hashPassword(password: string): Promise<string> {
  // Те же параметры, что в scripts/hash-password.mjs.
  // 2 = Algorithm.Argon2id: в типах пакета это const enum, при verbatimModuleSyntax его нельзя импортировать.
  return hash(password, { algorithm: 2, memoryCost: 65_536, timeCost: 3, parallelism: 1, outputLen: 32 })
}

function requireUsername(input: unknown): string {
  const name = typeof input === 'string' ? input.trim() : ''
  if (!usernamePattern.test(name)) {
    throw createError({ statusCode: 400, message: 'Логин: 2–32 символа, латиница, цифры, точка, дефис или подчёркивание.' })
  }
  return name
}

function requireDisplayName(input: unknown, fallback: string): string {
  const name = typeof input === 'string' ? input.trim() : ''
  if (!name) return fallback
  if (Array.from(name).length > 60 || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) {
    throw createError({ statusCode: 400, message: 'Имя: в одну строку, до 60 символов.' })
  }
  return name
}

function requireRole(input: unknown): Role {
  if (input === 'admin' || input === 'user') return input
  throw createError({ statusCode: 400, message: 'Неизвестная роль.' })
}

export async function createUser(input: Record<string, unknown>, actorPrimary = false): Promise<User> {
  const username = requireUsername(input.username)
  const password = requirePassword(input.password)
  const role = input.role === undefined ? 'user' : requireRole(input.role)
  const displayName = requireDisplayName(input.displayName, username)
  const requested = normalizePermissions(input.permissions)
  // «Обновлять панель» выдаёт только главная учётка.
  const permissions = { ...requested, update: actorPrimary && requested.update }
  const db = getDatabase()
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
    throw createError({ statusCode: 409, message: 'Такой логин уже есть.' })
  }
  if ((db.prepare('SELECT count(*) AS n FROM users').get() as { n: number }).n >= 50) {
    throw createError({ statusCode: 400, message: 'Можно создать не больше 50 учётных записей.' })
  }
  const id = randomUUID()
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO users (id, username, display_name, password_hash, role, permissions, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, username, displayName, await hashPassword(password), role, JSON.stringify(permissions), now, now)
  return getUser(id)!
}

function activeAdmins(exceptId: string): number {
  return (getDatabase().prepare("SELECT count(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND id != ?")
    .get(exceptId) as { n: number }).n
}

/** Изменение учётки администратором. Сам себя администратор не может отключить или понизить. */
export async function updateUser(id: string, actorId: string, input: Record<string, unknown>): Promise<User> {
  const current = getUser(id)
  if (!current) throw createError({ statusCode: 404, message: 'Учётная запись не найдена.' })
  // Главную учётку (у неё доступ к серверу от root) меняет только она сама. Иначе второй администратор
  // мог бы задать ей пароль, войти и получить команды от root. Свой пароль — только через change-pass.
  if (current.primary && id !== actorId) {
    throw createError({ statusCode: 403, message: 'Главную учётную запись может изменять только она сама.' })
  }
  if (current.primary && input.password !== undefined) {
    throw createError({ statusCode: 400, message: 'Свой пароль меняется в блоке «Сменить пароль» с вводом текущего.' })
  }
  const db = getDatabase()
  const role = input.role === undefined ? current.role : requireRole(input.role)
  const disabled = input.disabled === undefined ? current.disabled : input.disabled === true
  if ((role !== 'admin' || disabled) && current.role === 'admin' && !current.disabled) {
    if (id === actorId) throw createError({ statusCode: 400, message: 'Нельзя отключить или понизить свою учётку.' })
    if (current.primary) throw createError({ statusCode: 400, message: 'Главную учётку нельзя отключить или понизить.' })
    if (!activeAdmins(id)) throw createError({ statusCode: 400, message: 'Должен остаться хотя бы один администратор.' })
  }
  const displayName = input.displayName === undefined ? current.displayName : requireDisplayName(input.displayName, current.username)
  const requested = input.permissions === undefined ? current.permissions : normalizePermissions(input.permissions, current.permissions)
  // «Обновлять панель» меняет только главная учётка: иначе администратор мог бы выдать его сам себе.
  const actorPrimary = getUser(actorId)?.primary === true
  const permissions = { ...requested, update: current.primary ? true : actorPrimary ? requested.update : current.permissions.update }
  // Пароль проверяем и хешируем до записи, чтобы при ошибке не сохранить права наполовину.
  const hashValue = input.password !== undefined ? await hashPassword(requirePassword(input.password, 'Новый пароль')) : undefined
  const now = new Date().toISOString()
  db.prepare('UPDATE users SET display_name = ?, role = ?, permissions = ?, disabled = ?, password_hash = coalesce(?, password_hash), updated_at = ? WHERE id = ?')
    .run(displayName, role, JSON.stringify(permissions), disabled ? 1 : 0, hashValue ?? null, now, id)
  // Новые права и пароль действуют сразу: выходим из всех сессий этой учётки (кроме своей).
  if (input.password !== undefined || disabled || role !== current.role) {
    if (id !== actorId) db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(id)
  }
  return getUser(id)!
}

/** Смена своего пароля. Остальные сессии этой учётки закрываются. */
export async function changeOwnPassword(id: string, keepTokenHash: string, nextInput: unknown): Promise<void> {
  const hashValue = await hashPassword(requirePassword(nextInput, 'Новый пароль'))
  const db = getDatabase()
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashValue, new Date().toISOString(), id)
  db.prepare('DELETE FROM auth_sessions WHERE user_id = ? AND token_hash != ?').run(id, keepTokenHash)
}

/** Удаляет учётку вместе с её чатами и файлами. Статистика расхода остаётся. */
export function deleteUser(id: string, actorId: string): void {
  const user = getUser(id)
  if (!user) throw createError({ statusCode: 404, message: 'Учётная запись не найдена.' })
  if (id === actorId) throw createError({ statusCode: 400, message: 'Нельзя удалить свою учётку.' })
  if (user.primary) throw createError({ statusCode: 400, message: 'Главную учётку удалить нельзя.' })
  if (user.role === 'admin' && !activeAdmins(id)) throw createError({ statusCode: 400, message: 'Должен остаться хотя бы один администратор.' })
  const db = getDatabase()
  const chats = db.prepare('SELECT id FROM chats WHERE user_id = ?').all(id) as Array<{ id: string }>
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(id)
    resetUserFolders(id)
    db.prepare('DELETE FROM chats WHERE user_id = ?').run(id)
    db.prepare('DELETE FROM chat_groups WHERE user_id = ?').run(id)
    db.prepare('DELETE FROM users WHERE id = ?').run(id)
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(`prefs:${id}`)
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(`connectors:${id}`)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  for (const chat of chats) removeChatFiles(chat.id)
}

/** Сколько ответов Claude учётка получила с начала суток (по времени сервера). */
export function answersToday(userId: string): number {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const since = start.toISOString()
  const db = getDatabase()
  // Расход пишется только по завершённым ответам Claude, а сообщения пропадают при удалении чата.
  // Берём большее из двух, чтобы лимит не обходился ни остановкой ответа, ни удалением чата.
  const logged = db.prepare(`SELECT COUNT(DISTINCT created_at || '|' || IFNULL(chat_id, '')) AS n
    FROM usage_log WHERE user_id = ? AND created_at >= ?`).get(userId, since) as { n: number }
  const asked = db.prepare(`SELECT COUNT(*) AS n FROM messages m JOIN chats c ON c.id = m.chat_id
    WHERE c.user_id = ? AND m.role = 'user' AND m.created_at >= ?`).get(userId, since) as { n: number }
  const accepted = db.prepare('SELECT COUNT(*) AS n FROM answer_log WHERE user_id = ? AND created_at >= ?')
    .get(userId, since) as { n: number }
  return Math.max(Number(logged.n) || 0, Number(asked.n) || 0, Number(accepted.n) || 0)
}

/**
 * Засчитывает запрос в дневной лимит сразу при приёме. Вызывать синхронно после enforcePermissions
 * (без await между ними), тогда параллельные запросы не пройдут лимит вместе.
 */
export function reserveAnswer(userId: string): string {
  const id = randomUUID()
  const db = getDatabase()
  db.prepare('DELETE FROM answer_log WHERE created_at < ?').run(new Date(Date.now() - 3 * 86_400_000).toISOString())
  db.prepare('INSERT INTO answer_log (id, user_id, created_at) VALUES (?, ?, ?)').run(id, userId, new Date().toISOString())
  return id
}

/** Запрос не принят (ошибка до отправки в модель) — возвращаем его в лимит. */
export function releaseAnswer(id: string): void {
  getDatabase().prepare('DELETE FROM answer_log WHERE id = ?').run(id)
}

const effortRank: Record<EffortLevel, number> = { low: 0, medium: 1, high: 2 }

/** Проверяет запрос на ответ по правам учётки. Возвращает модель, которую нужно использовать. */
export function enforcePermissions(
  user: User,
  request: { mode: AccessMode; model?: AccessModel | `m:${string}`; effort?: EffortLevel },
): { model?: AccessModel | `m:${string}` } {
  const p = user.permissions
  if (isServerMode(request.mode) && !user.primary) {
    throw createError({ statusCode: 403, message: 'Доступ к серверу (Сервер, AUTO, AUTO root) есть только у главной учётной записи.' })
  }
  if (request.mode === 'edit' && !user.primary) {
    throw createError({ statusCode: 403, message: 'Правка черновика панели доступна только главной учётной записи.' })
  }
  if (!p.modes.includes(request.mode)) {
    throw createError({ statusCode: 403, message: 'Этот режим недоступен для вашей учётной записи.' })
  }
  if (request.effort && effortRank[request.effort] > effortRank[p.maxEffort]) {
    throw createError({ statusCode: 403, message: 'Такая глубина размышлений недоступна для вашей учётной записи.' })
  }
  let model = request.model
  // Модели совместимого сервиса (m:<id>) — только учёткам, которым разрешены все модели.
  if (model?.startsWith('m:')) {
    if (p.models.length < allModels.length) {
      throw createError({ statusCode: 403, message: 'Модели внешнего сервиса доступны только учёткам, которым разрешены все модели.' })
    }
  } else if (model && !p.models.includes(model as AccessModel)) {
    throw createError({ statusCode: 403, message: 'Эта модель недоступна для вашей учётной записи.' })
  }
  // «Авто» означает модель по умолчанию, она может быть любой — подставляем разрешённую.
  if (!model && p.models.length < allModels.length) model = p.models[0]
  if (p.dailyLimit > 0 && answersToday(user.id) >= p.dailyLimit) {
    throw createError({ statusCode: 429, message: `Дневной лимит ответов (${p.dailyLimit}) исчерпан. Он обновится в полночь.` })
  }
  return { model }
}
