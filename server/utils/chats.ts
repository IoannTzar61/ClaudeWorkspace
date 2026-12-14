import { randomUUID } from 'node:crypto'
import { createError } from 'h3'
import { getDatabase } from './database'
import { chatAttachments, removeChatFiles, type Attachment } from './attachments'
import { resetChatFolders } from './folders'
import { allModes, allModels, effortLevels, type AccessMode, type AccessModel, type EffortLevel } from './users'
import { isProviderModelChoice } from './provider-models'

interface Chat {
  id: string
  title: string
  updatedAt: string
  groupId: string | null
  /** В чате был доступ к серверу (режимы Сервер / AUTO / AUTO root). */
  serverAccess: boolean
  /** Чат запущен из меню «Агенты». */
  agentId: string | null
  /** Закреплён наверху списка. */
  pinned: boolean
  /** Режим, модель и глубина, выбранные в этом чате. */
  settings: ChatSettings | null
}

interface ChatSettings {
  mode: AccessMode
  /** '' — по умолчанию, алиас Claude или m:<id> — модель совместимого сервиса. */
  model: AccessModel | `m:${string}` | ''
  effort: EffortLevel
}

interface ChatGroup {
  id: string
  name: string
}

interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  attachments?: Attachment[]
}

interface ChatRow {
  id: string
  title: string
  updated_at: string
  claude_session_id: string | null
  group_id: string | null
  server_access?: number
  agent_id?: string | null
  pinned?: number
  pref_mode?: string | null
  pref_model?: string | null
  pref_effort?: string | null
}

const chatColumns = 'id, title, updated_at, claude_session_id, group_id, server_access, agent_id, pinned, pref_mode, pref_model, pref_effort'

function publicChat(row: ChatRow): Chat {
  return {
    id: row.id, title: row.title, updatedAt: row.updated_at, groupId: row.group_id ?? null,
    serverAccess: row.server_access === 1, agentId: row.agent_id ?? null, pinned: row.pinned === 1,
    settings: row.pref_mode
      ? { mode: row.pref_mode as AccessMode, model: (row.pref_model ?? '') as ChatSettings['model'], effort: (row.pref_effort ?? 'low') as EffortLevel }
      : null,
  }
}

export function listChats(userId: string): Chat[] {
  const rows = getDatabase().prepare(
    `SELECT ${chatColumns} FROM chats WHERE user_id = ? ORDER BY updated_at DESC, rowid DESC`,
  ).all(userId) as unknown as ChatRow[]
  return rows.map(publicChat)
}

export function pinChat(userId: string, id: string | undefined, input: unknown): Chat {
  if (typeof input !== 'boolean') throw createError({ statusCode: 400, message: 'Нечего изменять.' })
  const row = getDatabase().prepare(`UPDATE chats SET pinned = ? WHERE id = ? AND user_id = ? RETURNING ${chatColumns}`)
    .get(input ? 1 : 0, requireChatId(id), userId) as unknown as ChatRow | undefined
  if (!row) throw createError({ statusCode: 404, message: 'Чат не найден.' })
  return publicChat(row)
}

/** Запоминает выбор в чате. Права здесь не проверяются: их проверяет enforcePermissions при каждом сообщении. */
export function saveChatSettings(userId: string, id: string | undefined, input: unknown): Chat {
  const record = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const mode = record.mode as AccessMode
  const model = record.model as ChatSettings['model']
  const effort = record.effort as EffortLevel
  const knownModel = model === '' || allModels.includes(model as AccessModel) || isProviderModelChoice(model)
  if (!allModes.includes(mode) || !knownModel || !effortLevels.includes(effort)) {
    throw createError({ statusCode: 400, message: 'Неизвестные настройки чата.' })
  }
  const row = getDatabase().prepare(`UPDATE chats SET pref_mode = ?, pref_model = ?, pref_effort = ? WHERE id = ? AND user_id = ? RETURNING ${chatColumns}`)
    .get(mode, model, effort, requireChatId(id), userId) as unknown as ChatRow | undefined
  if (!row) throw createError({ statusCode: 404, message: 'Чат не найден.' })
  return publicChat(row)
}

/** Поиск по названиям и тексту сообщений. Сравнение в JS: LIKE в SQLite не умеет регистр кириллицы. */
export function searchChats(userId: string, input: unknown): Array<{ chatId: string; snippet: string }> {
  const query = typeof input === 'string' ? input.trim().toLocaleLowerCase('ru') : ''
  if (query.length < 2 || query.length > 100) return []
  const found = new Map<string, string>()
  for (const chat of listChats(userId)) {
    if (chat.title.toLocaleLowerCase('ru').includes(query)) found.set(chat.id, '')
  }
  const rows = getDatabase().prepare(`
    SELECT m.chat_id AS chatId, m.content FROM messages m JOIN chats c ON c.id = m.chat_id
    WHERE c.user_id = ? ORDER BY m.seq DESC
  `).iterate(userId) as unknown as Iterable<{ chatId: string; content: string }>
  for (const row of rows) {
    if (found.size >= 50) break
    if (found.get(row.chatId)) continue
    const at = row.content.toLocaleLowerCase('ru').indexOf(query)
    if (at < 0) continue
    const start = Math.max(0, at - 30)
    found.set(row.chatId, (start ? '…' : '') + row.content.slice(start, at + query.length + 60).replace(/\s+/g, ' '))
  }
  return [...found].slice(0, 50).map(([chatId, snippet]) => ({ chatId, snippet }))
}

/** Отмечает, что в чате был доступ к серверу. */
export function markServerAccess(chatId: string): void {
  getDatabase().prepare('UPDATE chats SET server_access = 1 WHERE id = ?').run(chatId)
}

/** agent — уже проверенный агент этой учётки (findAgent): чат получает его имя и привязку. */
export function createChat(userId: string, groupInput?: unknown, agent?: { id: string; name: string; icon: string }): Chat {
  const id = randomUUID()
  const now = new Date().toISOString()
  const title = agent ? `${agent.icon} ${agent.name}`.slice(0, 120) : 'Новый чат'
  const groupId = groupInput == null || groupInput === '' ? null : findGroup(userId, groupInput).id
  getDatabase().prepare(
    'INSERT INTO chats (id, title, created_at, updated_at, group_id, user_id, agent_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(id, title, now, now, groupId, userId, agent?.id ?? null)
  return { id, title, updatedAt: now, groupId, serverAccess: false, agentId: agent?.id ?? null, pinned: false, settings: null }
}

/**
 * Основной чат агента; если его ещё нет или он удалён — создаётся и запоминается.
 * Все запросы синхронные, поэтому двойной клик не создаст два основных чата.
 */
export function openAgentChat(userId: string, agent: { id: string; name: string; icon: string }): Chat {
  const db = getDatabase()
  const row = db.prepare(`
    SELECT c.* FROM agents a JOIN chats c ON c.id = a.main_chat_id
    WHERE a.id = ? AND a.user_id = ? AND c.user_id = a.user_id AND c.agent_id = a.id
  `).get(agent.id, userId) as unknown as ChatRow | undefined
  if (row) return publicChat(row)
  const chat = createChat(userId, undefined, agent)
  db.prepare('UPDATE agents SET main_chat_id = ? WHERE id = ? AND user_id = ?').run(chat.id, agent.id, userId)
  return chat
}

function requireChatId(id: string | undefined): string {
  if (!id || !/^[a-f0-9-]{36}$/.test(id)) {
    throw createError({ statusCode: 404, message: 'Чат не найден.' })
  }
  return id
}

/** Удаляет чат вместе с сообщениями (ON DELETE CASCADE). */
export function deleteChat(userId: string, id: string | undefined): void {
  const chatId = requireChatId(id)
  const result = getDatabase().prepare('DELETE FROM chats WHERE id = ? AND user_id = ?').run(chatId, userId)
  if (!result.changes) throw createError({ statusCode: 404, message: 'Чат не найден.' })
  resetChatFolders(chatId)
  removeChatFiles(chatId)
}

/** Переносит чат в группу; null или '' — «Без группы». Дата чата не меняется. */
export function moveChat(userId: string, id: string | undefined, groupInput: unknown): Chat {
  const groupId = groupInput == null || groupInput === '' ? null : findGroup(userId, groupInput).id
  const row = getDatabase().prepare(`
    UPDATE chats SET group_id = ? WHERE id = ? AND user_id = ?
    RETURNING ${chatColumns}
  `).get(groupId, requireChatId(id), userId) as unknown as ChatRow | undefined
  if (!row) throw createError({ statusCode: 404, message: 'Чат не найден.' })
  return publicChat(row)
}

// ---------- Группы ----------

function requireGroupName(input: unknown): string {
  const name = typeof input === 'string' ? input.trim() : ''
  if (!name || Array.from(name).length > 60 || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) {
    throw createError({ statusCode: 400, message: 'Введите название группы в одну строку длиной до 60 символов.' })
  }
  return name
}

function findGroup(userId: string, id: unknown): ChatGroup {
  const row = typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)
    ? getDatabase().prepare('SELECT id, name FROM chat_groups WHERE id = ? AND user_id = ?').get(id, userId) as unknown as ChatGroup | undefined
    : undefined
  if (!row) throw createError({ statusCode: 404, message: 'Группа не найдена.' })
  return row
}

export function listGroups(userId: string): ChatGroup[] {
  return getDatabase().prepare(
    'SELECT id, name FROM chat_groups WHERE user_id = ? ORDER BY name COLLATE NOCASE, rowid',
  ).all(userId) as unknown as ChatGroup[]
}

export function createGroup(userId: string, nameInput: unknown): ChatGroup {
  const group = { id: randomUUID(), name: requireGroupName(nameInput) }
  if (listGroups(userId).length >= 100) throw createError({ statusCode: 400, message: 'Можно создать не больше 100 групп.' })
  getDatabase().prepare('INSERT INTO chat_groups (id, name, created_at, user_id) VALUES (?, ?, ?, ?)')
    .run(group.id, group.name, new Date().toISOString(), userId)
  return group
}

export function renameGroup(userId: string, id: unknown, nameInput: unknown): ChatGroup {
  const group = findGroup(userId, id)
  const name = requireGroupName(nameInput)
  getDatabase().prepare('UPDATE chat_groups SET name = ? WHERE id = ?').run(name, group.id)
  return { id: group.id, name }
}

/** Удаляет группу; её чаты остаются и попадают в «Без группы». */
export function deleteGroup(userId: string, id: unknown): void {
  const group = findGroup(userId, id)
  const db = getDatabase()
  db.exec('BEGIN IMMEDIATE')
  try {
    // Явно, на случай если внешние ключи отключены.
    db.prepare('UPDATE chats SET group_id = NULL WHERE group_id = ?').run(group.id)
    db.prepare('DELETE FROM chat_groups WHERE id = ?').run(group.id)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Чат этой учётки; чужой чат выглядит как несуществующий. */
export function findChat(userId: string, id: string | undefined): ChatRow {
  const row = getDatabase().prepare('SELECT * FROM chats WHERE id = ? AND user_id = ?')
    .get(requireChatId(id), userId) as unknown as ChatRow | undefined
  if (!row) throw createError({ statusCode: 404, message: 'Чат не найден.' })
  return row
}

export function renameChat(userId: string, id: string | undefined, input: unknown): Chat {
  const title = typeof input === 'string' ? input.trim() : ''
  if (!title || Array.from(title).length > 120 || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(title)) {
    throw createError({ statusCode: 400, message: 'Введите название в одну строку длиной до 120 символов.' })
  }

  const row = getDatabase().prepare(`
    UPDATE chats
    SET title = ?, title_is_custom = 1
    WHERE id = ? AND user_id = ?
    RETURNING ${chatColumns}
  `).get(title, requireChatId(id), userId) as unknown as ChatRow | undefined
  if (!row) throw createError({ statusCode: 404, message: 'Чат не найден.' })
  return publicChat(row)
}

export function chatDetail(userId: string, id: string | undefined): { chat: Chat, messages: Message[] } {
  const row = findChat(userId, id)
  const messages = getDatabase().prepare(`
    SELECT id, role, content, created_at AS createdAt
    FROM messages WHERE chat_id = ? ORDER BY seq
  `).all(row.id) as unknown as Message[]
  const byMessage = new Map<string, Attachment[]>()
  for (const file of chatAttachments(row.id)) {
    const list = byMessage.get(file.messageId!) ?? []
    list.push(file)
    byMessage.set(file.messageId!, list)
  }
  for (const message of messages) {
    const files = byMessage.get(message.id)
    if (files) message.attachments = files
  }
  return { chat: publicChat(row), messages }
}

export function recentChatContext(chatId: string): Array<Pick<Message, 'role' | 'content'>> {
  const recent = getDatabase().prepare(`
    SELECT role, substr(content, 1, 8000) || coalesce((
      SELECT char(10) || '[файлы: ' || group_concat(name || ' — ' || path, '; ') || ']'
      FROM attachments WHERE attachments.message_id = messages.id AND attachments.path != ''
    ), '') AS content
    FROM messages WHERE chat_id = ? ORDER BY seq DESC LIMIT 30
  `).all(chatId) as unknown as Array<Pick<Message, 'role' | 'content'>>
  const selection: typeof recent = []
  let remaining = 48_000
  for (const message of recent) {
    if (remaining <= 0) break
    const characters = Array.from(message.content)
    const content = characters.slice(0, remaining).join('')
    selection.push({ role: message.role, content })
    remaining -= characters.length
  }
  return selection.reverse()
}

export function recordMessage(
  chatId: string,
  role: Message['role'],
  content: string,
  sessionId?: string | null,
  titleHint?: string,
): string {
  const db = getDatabase()
  const now = new Date().toISOString()
  const messageId = randomUUID()
  db.exec('BEGIN IMMEDIATE')
  try {
    const firstMessage = !db.prepare('SELECT 1 FROM messages WHERE chat_id = ? LIMIT 1').get(chatId)
    db.prepare('INSERT INTO messages (id, chat_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(messageId, chatId, role, content, now)
    db.prepare(`
      UPDATE chats
      SET updated_at = ?,
          title = CASE WHEN title_is_custom = 0 THEN COALESCE(?, title) ELSE title END,
          claude_session_id = CASE WHEN ? THEN ? ELSE claude_session_id END
      WHERE id = ?
    `).run(now, firstMessage && role === 'user' ? (makeTitle(content || titleHint || '') || null) : null,
      sessionId === undefined ? 0 : 1, sessionId ?? null, chatId)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  return messageId
}

/**
 * Сбрасывает сохранённую сессию модели (п. 5.2 плана 0.9.7). Сообщения чата остаются:
 * следующий ответ пойдёт с текстовой историей, без картинок и файлов прошлых ходов.
 */
export function resetChatSession(chatId: string): void {
  getDatabase().prepare('UPDATE chats SET claude_session_id = NULL WHERE id = ?').run(chatId)
}

function makeTitle(content: string): string {
  const characters = Array.from(content.replace(/\s+/g, ' '))
  return characters.length > 56 ? characters.slice(0, 55).join('') + '…' : characters.join('')
}
