// Активные ответы Claude. Ответ живёт на сервере отдельно от соединения с браузером:
// браузер только подписывается на поток событий и может переподключиться к нему позже
// (после перезагрузки страницы, с другого устройства, после перезагрузки ПК).
// Остановить ответ может та же учётка из любой своей сессии.
import { writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { getDatabase } from './database'

export type RunFrame = { type: string; [key: string]: unknown }
type Listener = { send: (line: string) => void; end: () => void }

type ActiveRun = {
  chatId: string
  userId: string
  tokenHash: string
  mode: string
  since: string
  stop: (reason?: 'disconnect') => void
  frames: RunFrame[]
  listeners: Set<Listener>
  /** Пользователь перевёл ответ в фон: обрыв соединения его не останавливает. */
  background: boolean
  approvals: Set<string>
  partial: string
  dirty: boolean
  graceTimer?: ReturnType<typeof setTimeout>
  saveTimer?: ReturnType<typeof setInterval>
}

/** Сколько ждать переподключения, если браузер пропал, а ответ не переведён в фон. */
const reconnectGraceMs = 120_000
const draftSaveMs = 4_000
const maxFrames = 2_000
const partialLimit = 200_000

const runs = new Map<string, ActiveRun>()
const stateFile = join(dirname(resolve(process.env.WORKSPACE_DB_PATH || '.workspace-data/workspace.sqlite')), 'active-runs')

/** Число активных ответов в файле: apply-draft ждёт, пока ответы закончатся, прежде чем перезапускать панель. */
export function writeState() {
  void writeFile(stateFile, String(runs.size) + '\n', { mode: 0o600 }).catch(() => undefined)
}

function saveDraft(run: ActiveRun) {
  if (!run.dirty) return
  run.dirty = false
  try {
    getDatabase().prepare(`INSERT INTO run_drafts (chat_id, content, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(chat_id) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`)
      .run(run.chatId, run.partial, new Date().toISOString())
  } catch { /* черновик ответа не должен ломать сам ответ */ }
}

function dropDraft(chatId: string) {
  try { getDatabase().prepare('DELETE FROM run_drafts WHERE chat_id = ?').run(chatId) } catch { /* ignore */ }
}

export type RunHandle = {
  emit: (frame: RunFrame) => void
  /** Подписать браузер на поток. Возвращает функцию отписки. */
  attach: (send: Listener['send'], end: Listener['end']) => () => void
  finish: () => void
}

export function registerRun(
  chatId: string, userId: string, tokenHash: string, mode: string, stop: (reason?: 'disconnect') => void,
): RunHandle {
  const run: ActiveRun = {
    chatId, userId, tokenHash, mode, stop, since: new Date().toISOString(),
    frames: [], listeners: new Set(), background: false, approvals: new Set(), partial: '', dirty: false,
  }
  runs.set(chatId, run)
  run.saveTimer = setInterval(() => saveDraft(run), draftSaveMs)
  writeState()
  return {
    emit: frame => emitFrame(run, frame),
    attach: (send, end) => attachListener(run, send, end),
    finish: () => {
      if (runs.get(chatId) !== run) return
      runs.delete(chatId)
      clearInterval(run.saveTimer)
      if (run.graceTimer) clearTimeout(run.graceTimer)
      dropDraft(chatId)
      for (const listener of [...run.listeners]) {
        try { listener.end() } catch { /* ignore */ }
      }
      run.listeners.clear()
      writeState()
    },
  }
}

function emitFrame(run: ActiveRun, frame: RunFrame) {
  if (frame.type === 'delta' && typeof frame.text === 'string') {
    if (run.partial.length < partialLimit) {
      run.partial += frame.text
      run.dirty = true
    }
    // Подряд идущие куски текста храним одним кадром — так повтор для переподключения короче.
    const last = run.frames.at(-1)
    if (last?.type === 'delta' && typeof last.text === 'string' && last.text.length < 64_000) {
      run.frames[run.frames.length - 1] = { type: 'delta', text: last.text + frame.text }
    } else {
      run.frames.push({ ...frame })
    }
  } else if (frame.type !== 'ping') {
    if (frame.type === 'approval' && typeof frame.id === 'string') run.approvals.add(frame.id)
    if (frame.type === 'approval-result' && typeof frame.id === 'string') run.approvals.delete(frame.id)
    run.frames.push(frame)
    if (run.frames.length > maxFrames) {
      const index = run.frames.findIndex(item => item.type === 'tool')
      run.frames.splice(index >= 0 ? index : 0, 1)
    }
  }
  const line = JSON.stringify(frame) + '\n'
  for (const listener of [...run.listeners]) {
    try { listener.send(line) } catch { /* отписка придёт отдельно */ }
  }
}

function attachListener(run: ActiveRun, send: Listener['send'], end: Listener['end']): () => void {
  if (run.graceTimer) {
    clearTimeout(run.graceTimer)
    run.graceTimer = undefined
  }
  const listener = { send, end }
  // Сначала всё, что уже произошло в этом ответе, затем живой поток.
  const replay = run.frames.map(frame => JSON.stringify(frame) + '\n').join('')
  if (replay) send(replay)
  run.listeners.add(listener)
  let detached = false
  return () => {
    if (detached) return
    detached = true
    run.listeners.delete(listener)
    if (run.listeners.size || run.background || runs.get(run.chatId) !== run) return
    // Браузер пропал. Ждём переподключения (обновление страницы, обрыв сети), потом останавливаем.
    run.graceTimer = setTimeout(() => {
      run.graceTimer = undefined
      if (!run.listeners.size && !run.background && runs.get(run.chatId) === run) run.stop('disconnect')
    }, reconnectGraceMs)
  }
}

/** Подключиться к идущему ответу своего чата. null — ответа нет. */
export function attachRun(chatId: string, userId: string, send: Listener['send'], end: Listener['end']): (() => void) | null {
  const run = runs.get(chatId)
  if (!run || run.userId !== userId) return null
  return attachListener(run, send, end)
}

/** Перевести ответ в фон: он доработает, даже если закрыть вкладку или выключить компьютер. */
export function sendRunToBackground(chatId: string, userId: string): boolean {
  const run = runs.get(chatId)
  if (!run || run.userId !== userId) return false
  if (run.graceTimer) {
    clearTimeout(run.graceTimer)
    run.graceTimer = undefined
  }
  if (!run.background) {
    run.background = true
    emitFrame(run, { type: 'background' })
  }
  return true
}

export function hasRun(chatId: string): boolean {
  return runs.has(chatId)
}

/** Чаты, в которых сейчас отвечает Claude, для этой учётки. */
export function runningChats(userId: string): string[] {
  return [...runs].filter(([, run]) => run.userId === userId).map(([chatId]) => chatId)
}

export type RunState = { chatId: string; mode: string; since: string; background: boolean; awaitingApproval: boolean }

export function runStates(userId: string): RunState[] {
  return [...runs.values()].filter(run => run.userId === userId).map(run => ({
    chatId: run.chatId, mode: run.mode, since: run.since, background: run.background, awaitingApproval: run.approvals.size > 0,
  }))
}

/** true, если ответ был активен и остановлен. */
export function stopRun(chatId: string, userId: string): boolean {
  const run = runs.get(chatId)
  if (!run || run.userId !== userId) return false
  run.stop()
  return true
}

export function stopRunsOfSession(tokenHash: string): void {
  for (const run of [...runs.values()]) if (run.tokenHash === tokenHash) run.stop()
}

export function stopRunsOfUser(userId: string): void {
  for (const run of [...runs.values()]) if (run.userId === userId) run.stop()
}

// ---------- Монопольный доступ к серверу ----------
// Режимы Сервер / AUTO / AUTO root выполняют команды от root. Два таких ответа одновременно
// могут перезаписать работу друг друга, поэтому сервер в каждый момент «держит» только один чат.

export type ServerLock = { chatId: string; userId: string; mode: string; since: string }
let serverLock: ServerLock | null = null

/** Занимает сервер для чата. Возвращает текущего владельца, если сервер уже занят другим чатом. */
export function acquireServerLock(chatId: string, userId: string, mode: string): ServerLock | null {
  if (serverLock && serverLock.chatId !== chatId) return serverLock
  serverLock = { chatId, userId, mode, since: new Date().toISOString() }
  return null
}

export function releaseServerLock(chatId: string): void {
  if (serverLock?.chatId === chatId) serverLock = null
}

export function currentServerLock(): ServerLock | null {
  return serverLock
}
