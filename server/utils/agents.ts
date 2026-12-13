import { randomUUID } from 'node:crypto'
import { createError } from 'h3'
import { getDatabase, primaryAdminId } from './database'
import { allModes, allModels, effortLevels, isServerMode, type AccessMode, type AccessModel, type EffortLevel, type User } from './users'
import { isProviderModelChoice } from './provider-models'

/**
 * Агенты — сохранённые пресеты: инструкция + режим + модель + глубина.
 * Агент запускается отдельным чатом; инструкция дополняет системные правила (assistant.ts → agentSection).
 * Права учётки проверяются и при сохранении агента, и при каждом сообщении (enforcePermissions).
 */
export type Agent = {
  id: string
  name: string
  icon: string
  description: string
  instructions: string
  mode: AccessMode
  /** '' — модель по умолчанию, m:<id> — модель совместимого сервиса. */
  model: AccessModel | `m:${string}` | ''
  effort: EffortLevel
  /** Основной чат: открывается кликом по агенту. */
  mainChatId: string | null
  createdAt: string
  updatedAt: string
}

type AgentRow = {
  id: string; user_id: string; name: string; icon: string; description: string; instructions: string
  mode: string; model: string; effort: string; created_at: string; updated_at: string; main_chat_id?: string | null
}

const maxAgents = 50
const effortRank: Record<EffortLevel, number> = { low: 0, medium: 1, high: 2 }

function publicAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    description: row.description,
    instructions: row.instructions,
    mode: (allModes as readonly string[]).includes(row.mode) ? row.mode as AccessMode : 'chat',
    model: (allModels as readonly string[]).includes(row.model) ? row.model as AccessModel
      : isProviderModelChoice(row.model) ? row.model as `m:${string}` : '',
    effort: (effortLevels as readonly string[]).includes(row.effort) ? row.effort as EffortLevel : 'low',
    mainChatId: row.main_chat_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function text(value: unknown, field: string, max: number, required = false): string {
  const result = typeof value === 'string' ? value.trim() : ''
  if (required && !result) throw createError({ statusCode: 400, message: `Заполните поле «${field}».` })
  if (result.length > max) throw createError({ statusCode: 400, message: `Поле «${field}» длиннее ${max} символов.` })
  return result
}

/** Проверяет, что агент не выходит за права учётки. */
function validate(user: User, input: Record<string, unknown>, base?: Agent) {
  const name = text(input.name ?? base?.name, 'Имя', 60, true)
  const icon = (text(input.icon ?? base?.icon ?? '🤖', 'Значок', 16) || '🤖')
  const description = text(input.description ?? base?.description, 'Описание', 200)
  const instructions = text(input.instructions ?? base?.instructions, 'Инструкция', 8000, true)
  const mode = (input.mode ?? base?.mode ?? 'chat') as AccessMode
  if (!allModes.includes(mode)) throw createError({ statusCode: 400, message: 'Неизвестный режим.' })
  if (isServerMode(mode) && !user.primary) {
    throw createError({ statusCode: 403, message: 'Агенты с доступом к серверу может создавать только главная учётная запись.' })
  }
  if (!user.permissions.modes.includes(mode)) throw createError({ statusCode: 403, message: 'Этот режим недоступен для вашей учётной записи.' })
  const model = (input.model ?? base?.model ?? '') as Agent['model']
  const providerModel = isProviderModelChoice(model)
  if (model !== '' && !providerModel && !allModels.includes(model as AccessModel)) throw createError({ statusCode: 400, message: 'Неизвестная модель.' })
  if (providerModel && user.permissions.models.length < allModels.length) {
    throw createError({ statusCode: 403, message: 'Модели внешнего сервиса доступны только учёткам, которым разрешены все модели.' })
  }
  if (model !== '' && !providerModel && !user.permissions.models.includes(model as AccessModel)) throw createError({ statusCode: 403, message: 'Эта модель недоступна для вашей учётной записи.' })
  if (model === '' && user.permissions.models.length < allModels.length) {
    throw createError({ statusCode: 403, message: 'Выберите конкретную модель: «авто» доступна, только если разрешены все модели.' })
  }
  const effort = (input.effort ?? base?.effort ?? 'low') as EffortLevel
  if (!effortLevels.includes(effort)) throw createError({ statusCode: 400, message: 'Неизвестная глубина размышлений.' })
  if (effortRank[effort] > effortRank[user.permissions.maxEffort]) {
    throw createError({ statusCode: 403, message: 'Такая глубина размышлений недоступна для вашей учётной записи.' })
  }
  return { name, icon, description, instructions, mode, model, effort }
}

export function listAgents(userId: string): Agent[] {
  seedExampleAgents(userId)
  return (getDatabase().prepare('SELECT * FROM agents WHERE user_id = ? ORDER BY name COLLATE NOCASE, created_at')
    .all(userId) as unknown as AgentRow[]).map(publicAgent)
}

export function findAgent(userId: string, id: unknown): Agent {
  const row = typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)
    ? getDatabase().prepare('SELECT * FROM agents WHERE id = ? AND user_id = ?').get(id, userId) as AgentRow | undefined
    : undefined
  if (!row) throw createError({ statusCode: 404, message: 'Агент не найден.' })
  return publicAgent(row)
}

/** Агент чата для подстановки инструкции; без ошибки, если агента удалили. */
export function agentForChat(userId: string, agentId: string | null | undefined): Agent | undefined {
  if (!agentId) return undefined
  try { return findAgent(userId, agentId) } catch { return undefined }
}

export function createAgent(user: User, input: unknown): Agent {
  const record = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const db = getDatabase()
  const count = (db.prepare('SELECT count(*) AS n FROM agents WHERE user_id = ?').get(user.id) as { n: number }).n
  if (count >= maxAgents) throw createError({ statusCode: 400, message: `Не больше ${maxAgents} агентов на учётку.` })
  const agent = validate(user, record)
  const id = randomUUID()
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO agents (id, user_id, name, icon, description, instructions, mode, model, effort, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, user.id, agent.name, agent.icon, agent.description, agent.instructions, agent.mode, agent.model, agent.effort, now, now)
  return findAgent(user.id, id)
}

export function updateAgent(user: User, id: unknown, input: unknown): Agent {
  const current = findAgent(user.id, id)
  const record = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const agent = validate(user, record, current)
  getDatabase().prepare(`UPDATE agents SET name = ?, icon = ?, description = ?, instructions = ?, mode = ?, model = ?, effort = ?, updated_at = ?
    WHERE id = ? AND user_id = ?`)
    .run(agent.name, agent.icon, agent.description, agent.instructions, agent.mode, agent.model, agent.effort,
      new Date().toISOString(), current.id, user.id)
  return findAgent(user.id, current.id)
}

/** Удаляет агента. Его чаты остаются, просто без агента (ON DELETE SET NULL). */
export function deleteAgent(userId: string, id: unknown) {
  const agent = findAgent(userId, id)
  getDatabase().prepare('DELETE FROM agents WHERE id = ? AND user_id = ?').run(agent.id, userId)
}

/** Назначает основной чат агента: только свой чат и только этого агента. */
export function setMainChat(userId: string, id: unknown, chatId: unknown): Agent {
  const agent = findAgent(userId, id)
  const db = getDatabase()
  if (typeof chatId !== 'string' || !db.prepare('SELECT 1 FROM chats WHERE id = ? AND user_id = ? AND agent_id = ?').get(chatId, userId, agent.id)) {
    throw createError({ statusCode: 404, message: 'Чат этого агента не найден.' })
  }
  db.prepare('UPDATE agents SET main_chat_id = ? WHERE id = ? AND user_id = ?').run(chatId, agent.id, userId)
  return findAgent(userId, agent.id)
}

const examples: Array<Omit<Agent, 'id' | 'createdAt' | 'updatedAt' | 'mainChatId'>> = [
  {
    name: 'Админ сервера',
    icon: '🛠️',
    description: 'Диагностика и обслуживание сервера: службы, диск, обновления.',
    mode: 'server',
    model: 'sonnet',
    effort: 'medium',
    instructions: [
      'Ты системный администратор этого Linux-сервера.',
      '- Сначала собери факты (systemctl status, journalctl, df, free, ss), потом делай выводы.',
      '- Перед любой командой, которая что-то меняет, коротко объясни, что она сделает и как это откатить.',
      '- Не перезапускай службы и не ставь пакеты без явной просьбы.',
      '- В конце дай краткий итог: что проверено, что найдено, что рекомендуешь.',
    ].join('\n'),
  },
  {
    name: 'Разработчик панели',
    icon: '🧩',
    description: 'Правки кода этой панели в черновике, с объяснением изменений.',
    mode: 'edit',
    model: 'sonnet',
    effort: 'medium',
    instructions: [
      'Ты разработчик этой веб-панели (Nuxt 4, Vue, Nitro, SQLite).',
      '- Прежде чем править, прочитай нужные файлы и найди все места, которые затронет изменение.',
      '- Правь минимально и в стиле существующего кода, комментарии пиши по-русски.',
      '- Думай о безопасности: права учёток, проверка ввода, доступ к серверу.',
      '- В конце перечисли изменённые файлы и что проверить после применения.',
    ].join('\n'),
  },
  {
    name: 'Аналитик логов',
    icon: '🔎',
    description: 'Разбор журналов и ошибок без изменений на сервере.',
    mode: 'auto',
    model: 'sonnet',
    effort: 'medium',
    instructions: [
      'Ты аналитик журналов. Ты только читаешь, ничего не меняешь на сервере.',
      '- Используй journalctl, tail, grep по конкретным файлам; ограничивай вывод (-n, --since).',
      '- Группируй повторяющиеся ошибки, указывай время первого и последнего появления и количество.',
      '- Для каждой проблемы: вероятная причина, насколько серьёзно, что проверить или сделать.',
    ].join('\n'),
  },
]

/** Примеры агентов для главной учётки — один раз, когда она впервые открывает список агентов. */
function seedExampleAgents(userId: string) {
  const db = getDatabase()
  if (db.prepare("SELECT 1 FROM app_settings WHERE key = 'agents_seeded'").get()) return
  const owner = primaryAdminId()
  if (!owner || owner !== userId) return
  const now = new Date().toISOString()
  const insert = db.prepare(`INSERT INTO agents (id, user_id, name, icon, description, instructions, mode, model, effort, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const agent of examples) {
    insert.run(randomUUID(), owner, agent.name, agent.icon, agent.description, agent.instructions, agent.mode, agent.model, agent.effort, now, now)
  }
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('agents_seeded', '1')").run()
}
