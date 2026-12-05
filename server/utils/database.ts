import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

let connection: DatabaseSync | undefined

const envHashPattern = /^\$argon2id\$v=19\$m=\d{1,7},t=\d{1,2},p=\d{1,2}\$[A-Za-z0-9+/]{22,86}\$[A-Za-z0-9+/]{43,86}$/

/**
 * Главная учётная запись «admin». Создаётся из WORKSPACE_PASSWORD_HASH (app.env) при первом запуске.
 * Дальше пароль меняется в панели. Если в app.env записать новый хеш и перезапустить службу,
 * он снова станет паролем admin — это способ восстановить доступ, если пароль забыт.
 */
function bootstrapAdmin(db: DatabaseSync) {
  const setting = (key: string) =>
    (db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
  const store = (key: string, value: string) =>
    db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  const now = new Date().toISOString()
  const envHash = process.env.WORKSPACE_PASSWORD_HASH?.trim() ?? ''
  let primaryId = setting('primary_admin_id')
  if (primaryId && !db.prepare('SELECT 1 FROM users WHERE id = ?').get(primaryId)) primaryId = undefined

  if (envHashPattern.test(envHash)) {
    if (!primaryId) {
      const newId = randomUUID()
      primaryId = newId
      const taken = db.prepare("SELECT 1 FROM users WHERE username = 'admin'").get()
      db.prepare(`INSERT INTO users (id, username, display_name, password_hash, role, permissions, created_at, updated_at)
        VALUES (?, ?, 'Администратор', ?, 'admin', '{}', ?, ?)`).run(newId, taken ? 'admin-' + newId.slice(0, 4) : 'admin', envHash, now, now)
      store('primary_admin_id', newId)
      store('admin_env_hash', envHash)
    } else if (setting('admin_env_hash') !== envHash) {
      db.prepare("UPDATE users SET password_hash = ?, role = 'admin', disabled = 0, updated_at = ? WHERE id = ?").run(envHash, now, primaryId)
      db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(primaryId)
      store('admin_env_hash', envHash)
    }
  }
  if (primaryId) {
    // Всё, что было создано до появления учёток, принадлежит главной учётке.
    for (const table of ['chats', 'chat_groups', 'usage_log']) {
      db.prepare(`UPDATE ${table} SET user_id = ? WHERE user_id IS NULL`).run(primaryId)
    }
  }
}

export function primaryAdminId(): string | undefined {
  return (getDatabase().prepare("SELECT value FROM app_settings WHERE key = 'primary_admin_id'").get() as { value: string } | undefined)?.value
}

export function getDatabase(): DatabaseSync {
  if (connection) return connection

  const filename = resolve(process.env.WORKSPACE_DB_PATH || '.workspace-data/workspace.sqlite')
  mkdirSync(dirname(filename), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(filename)
  try {
    db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS auth_sessions (
        token_hash TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        claude_session_id TEXT,
        title_is_custom INTEGER NOT NULL DEFAULT 0 CHECK (title_is_custom IN (0, 1))
      ) STRICT;

      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE INDEX IF NOT EXISTS messages_chat_seq ON messages(chat_id, seq);

      CREATE TABLE IF NOT EXISTS chat_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;

      -- Файлы в чате: direction 'in' — прислал пользователь, 'out' — отдал Claude.
      -- message_id пуст, пока файл загружен, но сообщение ещё не отправлено.
      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        message_id TEXT,
        direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        path TEXT NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE INDEX IF NOT EXISTS attachments_chat ON attachments(chat_id, message_id);

      -- Расход по каждому ответу Claude: токены, оценка стоимости по ценам API, время.
      -- chat_id без внешнего ключа: после удаления чата расход остаётся в статистике.
      CREATE TABLE IF NOT EXISTS usage_log (
        seq INTEGER PRIMARY KEY,
        chat_id TEXT,
        model TEXT NOT NULL,
        mode TEXT NOT NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        cache_read_tokens INTEGER NOT NULL,
        cache_write_tokens INTEGER NOT NULL,
        cost_usd REAL NOT NULL,
        duration_ms INTEGER NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE INDEX IF NOT EXISTS usage_log_time ON usage_log(created_at);

      -- Учётные записи. role 'admin' — полный доступ, 'user' — по списку прав в permissions (JSON).
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
        permissions TEXT NOT NULL DEFAULT '{}',
        disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_login_at TEXT
      ) STRICT;

      -- Служебные значения панели (например, какой хеш из app.env уже применён к admin).
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) STRICT;

      -- Агенты: сохранённые пресеты (инструкция, режим, модель, глубина). См. agents.ts.
      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT '🤖',
        description TEXT NOT NULL DEFAULT '',
        instructions TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'chat',
        model TEXT NOT NULL DEFAULT '',
        effort TEXT NOT NULL DEFAULT 'low',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS agents_user ON agents(user_id);

      -- Текст ответа, который ещё пишется. Сохраняется каждые несколько секунд,
      -- чтобы при перезапуске панели написанное не пропало.
      CREATE TABLE IF NOT EXISTS run_drafts (
        chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
        content TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
    `)
    const hasColumn = (table: string, column: string) =>
      Boolean(db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(column))
    // Сессии без владельца (до появления учёток) больше не действуют: нужно войти заново.
    if (!hasColumn('auth_sessions', 'user_id')) {
      db.exec('DELETE FROM auth_sessions')
      db.exec('ALTER TABLE auth_sessions ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE')
    }
    for (const table of ['chats', 'chat_groups', 'usage_log']) {
      if (!hasColumn(table, 'user_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN user_id TEXT`)
    }
    db.exec('CREATE INDEX IF NOT EXISTS chats_user ON chats(user_id, updated_at)')
    db.exec('CREATE INDEX IF NOT EXISTS chat_groups_user ON chat_groups(user_id)')
    db.exec('CREATE INDEX IF NOT EXISTS usage_log_user ON usage_log(user_id, created_at)')
    if (!db.prepare("SELECT 1 FROM pragma_table_info('chats') WHERE name = 'title_is_custom'").get()) {
      db.exec('ALTER TABLE chats ADD COLUMN title_is_custom INTEGER NOT NULL DEFAULT 0 CHECK (title_is_custom IN (0, 1))')
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('chats') WHERE name = 'group_id'").get()) {
      // При удалении группы её чаты остаются, просто переходят в «Без группы».
      db.exec('ALTER TABLE chats ADD COLUMN group_id TEXT REFERENCES chat_groups(id) ON DELETE SET NULL')
    }
    db.exec('CREATE INDEX IF NOT EXISTS chats_group ON chats(group_id)')
    if (!hasColumn('chats', 'server_access')) {
      // Отметка «в этом чате был доступ к серверу» (режимы Сервер / AUTO / AUTO root).
      db.exec('ALTER TABLE chats ADD COLUMN server_access INTEGER NOT NULL DEFAULT 0 CHECK (server_access IN (0, 1))')
      // Прошлые чаты с доступом к серверу находим по журналу расхода.
      db.exec(`UPDATE chats SET server_access = 1 WHERE id IN
        (SELECT DISTINCT chat_id FROM usage_log WHERE mode IN ('server', 'auto', 'auto-full') AND chat_id IS NOT NULL)`)
    }
    if (!hasColumn('chats', 'agent_id')) {
      // Чат, запущенный из меню «Агенты». При удалении агента чат остаётся без него.
      db.exec('ALTER TABLE chats ADD COLUMN agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL')
    }
    if (!hasColumn('agents', 'main_chat_id')) {
      // Основной чат агента: открывается кликом по агенту. После удаления чата — снова пусто.
      db.exec('ALTER TABLE agents ADD COLUMN main_chat_id TEXT REFERENCES chats(id) ON DELETE SET NULL')
      // У уже существующих агентов основным становится чат с самой свежей перепиской.
      db.exec(`UPDATE agents SET main_chat_id = (
        SELECT c.id FROM chats c WHERE c.agent_id = agents.id AND c.user_id = agents.user_id
        ORDER BY EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = c.id) DESC, c.updated_at DESC, c.rowid DESC
        LIMIT 1)`)
    }
    if (!hasColumn('chats', 'pinned')) {
      db.exec('ALTER TABLE chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1))')
    }
    // Режим, модель и глубина, выбранные в этом чате. NULL — ещё не выбирали.
    for (const column of ['pref_mode', 'pref_model', 'pref_effort']) {
      if (!hasColumn('chats', column)) db.exec(`ALTER TABLE chats ADD COLUMN ${column} TEXT`)
    }
    // Принятые запросы: дневной лимит не обходится остановкой ответа и удалением чата.
    db.exec('CREATE TABLE IF NOT EXISTS answer_log (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL) STRICT')
    db.exec('CREATE INDEX IF NOT EXISTS answer_log_user ON answer_log(user_id, created_at)')
    // Один раз: убираем пустые чаты агентов, наплодившиеся, когда каждый клик создавал новый чат.
    // Не трогаем основные, переименованные, разложенные по группам и всё, где есть сообщения или файлы.
    if (!db.prepare("SELECT 1 FROM app_settings WHERE key = 'agent_empty_chats_removed'").get()) {
      const removed = db.prepare(`DELETE FROM chats WHERE agent_id IS NOT NULL AND title_is_custom = 0 AND group_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = chats.id)
        AND NOT EXISTS (SELECT 1 FROM attachments f WHERE f.chat_id = chats.id)
        AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.main_chat_id = chats.id)`).run()
      db.prepare("INSERT INTO app_settings (key, value) VALUES ('agent_empty_chats_removed', ?)").run(String(removed.changes))
    }
    bootstrapAdmin(db)
    // Ответы, прерванные перезапуском панели: превращаем сохранённый текст в обычное сообщение.
    const drafts = db.prepare('SELECT chat_id, content FROM run_drafts').all() as Array<{ chat_id: string; content: string }>
    for (const row of drafts) {
      if (!row.content.trim()) continue
      const now = new Date().toISOString()
      db.prepare("INSERT INTO messages (id, chat_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)")
        .run(randomUUID(), row.chat_id, row.content.trimEnd() + '\n\n_(ответ прерван: панель перезапустилась)_', now)
      db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now, row.chat_id)
    }
    db.exec('DELETE FROM run_drafts')
    db.exec('COMMIT')
  } catch (error) {
    db.close()
    throw error
  }
  connection = db
  return db
}
