import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { execFile } from 'node:child_process'
import { accessSync, constants, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createError, type H3Event } from 'h3'
import { getDatabase } from './database'
import { requireUser } from './auth'

/**
 * Экземпляр панели: версия, первый вход, обновления с GitHub и домен.
 * Тяжёлую работу (сборка, сертификат, Nginx) делают скрипты в /opt/claude-workspace/bin,
 * панель только запускает их отдельной службой systemd и читает их файлы состояния.
 */

const installRoot = process.env.WORKSPACE_INSTALL_DIR || '/opt/claude-workspace'
const binDir = join(installRoot, 'bin')
export const hostnamePattern = /^(?=.{4,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.[a-z]{2,63}$/
const tagPattern = /^v\d{1,4}\.\d{1,4}\.\d{1,4}$/

export function dataDir() {
  return dirname(resolve(process.env.WORKSPACE_DB_PATH || '.workspace-data/workspace.sqlite'))
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function readText(path: string) {
  try { return readFileSync(path, 'utf8').trim() } catch { return '' }
}

export function currentVersion() {
  const tag = readText(join(process.cwd(), 'VERSION'))
  if (tag) return tag
  const pkg = readJson(join(process.cwd(), 'package.json'))
  return typeof pkg?.version === 'string' ? 'v' + pkg.version : 'dev'
}

/* ---------- Первый вход ---------- */

const setupTokenFile = () => join(dataDir(), 'setup-token')

function hasUsers() {
  return Boolean(getDatabase().prepare('SELECT 1 FROM users LIMIT 1').get())
}

/** Учёток ещё нет, а установщик оставил одноразовый ключ: панель ждёт создания администратора. */
export function setupPending() {
  return !hasUsers() && readText(setupTokenFile()).length === 64
}

/** Сверяет ключ из ссылки установщика. В файле лежит только SHA-256 ключа. */
export function setupKeyValid(key: unknown) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(key)) return false
  const stored = readText(setupTokenFile())
  if (!/^[a-f0-9]{64}$/.test(stored)) return false
  const given = createHash('sha256').update(key).digest()
  return timingSafeEqual(given, Buffer.from(stored, 'hex'))
}

/** Создаёт главную учётку admin. Вызывается один раз, пока учёток нет. */
export function createPrimaryAdmin(passwordHash: string) {
  const db = getDatabase()
  const now = new Date().toISOString()
  const id = randomUUID()
  db.exec('BEGIN IMMEDIATE')
  try {
    if (hasUsers()) throw createError({ statusCode: 409, message: 'Администратор уже создан. Войдите со своим паролем.' })
    db.prepare(`INSERT INTO users (id, username, display_name, password_hash, role, permissions, created_at, updated_at)
      VALUES (?, 'admin', 'Администратор', ?, 'admin', '{}', ?, ?)`).run(id, passwordHash, now, now)
    db.prepare(`INSERT INTO app_settings (key, value) VALUES ('primary_admin_id', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(id)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  rmSync(setupTokenFile(), { force: true })
  return id
}

/* ---------- Права ---------- */

/** Обновления и домен меняет только главная учётка admin. */
export function requirePrimary(event: H3Event) {
  const session = requireUser(event)
  if (!session.user.primary) {
    throw createError({ statusCode: 403, message: 'Доступно только главной учётке admin.' })
  }
  return session
}

/** Проверку и установку обновлений может делать главная учётка и учётки с правом «Обновлять панель». */
export function canUpdatePanel(user: { primary: boolean; permissions: { update?: boolean } }) {
  return user.primary || user.permissions.update === true
}

export function requireUpdater(event: H3Event) {
  const session = requireUser(event)
  if (!canUpdatePanel(session.user)) {
    throw createError({ statusCode: 403, message: 'Обновлять панель этой учётной записи не разрешено.' })
  }
  return session
}

/**
 * Что видит учётка в /api/instance. Версию видят все. Обновления — учётки с правом «Обновлять панель».
 * Адрес панели и смену домена — только главная учётка (manage).
 */
export function instanceView(user: { primary: boolean; permissions: { update?: boolean } }) {
  const version = currentVersion()
  const revision = readText(join(process.cwd(), 'REVISION')).slice(0, 12) || null
  if (!canUpdatePanel(user)) return { version, revision, manage: false, update: false }
  const status = instanceStatus()
  if (user.primary) return { ...status, manage: true, update: true }
  const { origin: _origin, domain: _domain, ...rest } = status
  return { ...rest, manage: false, update: true }
}

/* ---------- Состояние ---------- */

type Operation = { kind: string; state: 'running' | 'ok' | 'error'; message: string; at: string; log?: string }

function operation(): Operation | null {
  const value = readJson(join(dataDir(), 'instance-op.json'))
  if (!value || typeof value.kind !== 'string' || typeof value.state !== 'string') return null
  const op = value as unknown as Operation
  // Скрипт мог погибнуть, не записав итог: «идёт» дольше 2,5 часа считаем ошибкой.
  if (op.state === 'running' && Date.now() - Date.parse(op.at) > 9_000_000) {
    return { ...op, state: 'error', message: 'Операция не завершилась. Проверьте журнал на сервере.' }
  }
  return op
}

function tools() {
  try {
    accessSync(join(binDir, 'cw-update'), constants.X_OK)
    accessSync(join(binDir, 'cw-domain'), constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function instanceStatus() {
  const update = readJson(join(dataDir(), 'update.json'))
  const origin = (process.env.WORKSPACE_ORIGIN || '').trim()
  let host = ''
  try { host = new URL(origin).hostname } catch { /* без адреса */ }
  const latest = typeof update?.latest === 'string' && tagPattern.test(update.latest) ? update.latest : null
  const version = currentVersion()
  return {
    version,
    revision: readText(join(process.cwd(), 'REVISION')).slice(0, 12) || null,
    origin,
    domain: host && !/^[\d.]+$/.test(host) && !host.includes(':') ? host : null,
    repo: typeof update?.repo === 'string' ? update.repo : null,
    latest,
    updateAvailable: Boolean(latest && newer(latest, version)),
    checkedAt: typeof update?.checkedAt === 'string' ? update.checkedAt : null,
    checkError: typeof update?.error === 'string' ? update.error : null,
    operation: operation(),
    tools: tools(),
  }
}

function parts(tag: string) {
  return tag.replace(/^v/, '').split('.').map(part => Number.parseInt(part, 10) || 0)
}

export function newer(candidate: string, current: string) {
  if (!tagPattern.test(current)) return true
  const a = parts(candidate)
  const b = parts(current)
  for (let i = 0; i < 3; i++) if (a[i]! !== b[i]!) return a[i]! > b[i]!
  return false
}

/* ---------- Запуск скриптов ---------- */

function run(file: string, args: string[], timeout: number) {
  return new Promise<string>((resolvePromise, reject) => {
    execFile(file, args, { timeout, maxBuffer: 256 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error((stderr || stdout || error.message).toString().trim().split('\n').slice(-3).join(' ')))
      else resolvePromise(stdout.toString())
    })
  })
}

function assertIdle() {
  if (operation()?.state === 'running') {
    throw createError({ statusCode: 409, message: 'Уже идёт другая операция. Дождитесь её окончания.' })
  }
  if (!tools()) {
    throw createError({ statusCode: 503, message: 'На сервере нет скриптов обслуживания. Переустановите панель установщиком.' })
  }
}

export async function checkUpdates() {
  if (!tools()) throw createError({ statusCode: 503, message: 'На сервере нет скриптов обслуживания.' })
  try {
    await run(join(binDir, 'cw-update'), ['--check'], 60_000)
  } catch (error) {
    throw createError({ statusCode: 502, message: 'Не удалось проверить обновления: ' + (error as Error).message.slice(0, 300) })
  }
  return instanceStatus()
}

/** Отдельная служба systemd: она переживёт перезапуск панели посреди обновления. */
async function startDetached(name: string, args: string[]) {
  const unit = `cw-${name}-${Date.now()}`
  try {
    await run('/usr/bin/systemd-run', ['--unit=' + unit, '--collect', '--quiet', '--', ...args], 20_000)
  } catch (error) {
    throw createError({ statusCode: 500, message: 'Не удалось запустить: ' + (error as Error).message.slice(0, 300) })
  }
  return unit
}

/**
 * Шаги установки (службы, fail2ban, браузер, nginx) должны быть выполнены для текущей версии.
 * При обновлении их запускает cw-update прежней версии, а в нём новых шагов может не быть.
 * Поэтому панель при запуске сверяет support.json со своей версией и при расхождении
 * один раз запускает cw-update --post-install (он сам дождётся конца обновления).
 */
export async function ensurePostInstall() {
  const version = currentVersion()
  if (version === 'dev' || !tools()) return
  if (readJson(join(dataDir(), 'support.json'))?.version === version) return
  if (!readText(join(binDir, 'cw-update')).includes('--post-install)')) return
  try {
    const unit = await startDetached('post-install', [join(binDir, 'cw-update'), '--post-install'])
    console.info(`[instance] шаги установки ${version} запущены: ${unit}`)
  } catch (error) {
    console.warn('[instance] не удалось запустить шаги установки:', (error as Error).message)
  }
}

export async function startUpdate(tag: unknown) {
  assertIdle()
  const status = instanceStatus()
  if (typeof tag !== 'string' || !tagPattern.test(tag) || tag !== status.latest) {
    throw createError({ statusCode: 400, message: 'Можно поставить только последнюю найденную версию. Сначала проверьте обновления.' })
  }
  if (!newer(tag, status.version)) throw createError({ statusCode: 400, message: 'Эта версия уже установлена.' })
  return startDetached('update', [join(binDir, 'cw-update'), '--apply', tag])
}

export async function startDomainChange(domain: unknown) {
  assertIdle()
  const value = typeof domain === 'string' ? domain.trim().toLowerCase().replace(/\.$/, '') : ''
  if (value !== '' && !hostnamePattern.test(value)) {
    throw createError({ statusCode: 400, message: 'Домен указан неверно. Пример: chat.example.ru' })
  }
  // Пустая строка — вернуться к адресу по IP.
  return startDetached('domain', value ? [join(binDir, 'cw-domain'), value] : [join(binDir, 'cw-domain'), '--ip'])
}
