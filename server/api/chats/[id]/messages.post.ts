import { createError, defineEventHandler, getRouterParam, sendStream, setResponseHeaders } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../../../utils/auth'
import {
  AssistantLimitError,
  effortChoices,
  isModelChoice,
  prepareAssistant,
  type ConversationLine,
  type EffortChoice,
  type ModelChoice,
  type streamAssistant,
} from '../../../utils/assistant'
import { findChat, markServerAccess, recentChatContext, recordMessage, resetChatSession, saveChatSettings } from '../../../utils/chats'
import { AssistantApiError, poisonsSession } from '../../../utils/api-errors'
import { createProjectApprover } from '../../../utils/project-approval'
import { acquireServerLock, registerRun, releaseServerLock, sendRunToBackground, type RunFrame } from '../../../utils/active-runs'
import { isShellMode, projectModes, type ProjectMode } from '../../../utils/project-sdk'
import {
  attachmentsForModel, dropUnlinked, linkAttachments, pendingUploads, shareServerFile, type ModelBlock,
} from '../../../utils/attachments'
import { recordUsage } from '../../../utils/usage'
import { enforcePermissions, releaseAnswer, reserveAnswer } from '../../../utils/users'
import { agentForChat } from '../../../utils/agents'
import { parseSlashCommand, skillPrompt } from '../../../utils/skills'
import { allowConnectorAlways, connectorAlwaysAllowed } from '../../../utils/connectors'
import { canUpdatePanel } from '../../../utils/instance'
import { addChatFolder, listChatFolders, placeUpload } from '../../../utils/folders'

/** Чаты, где идёт ответ; значение — принадлежит ли чат главной учётке. */
const activeChats = new Map<string, boolean>()
const encoder = new TextEncoder()

// Внутренние таймауты в assistant.ts: 570 с (чат и проект) / 7170 с. Внешний на 30 с больше,
// чтобы ответ завершался внутренним таймаутом и успевал сохранить частичный текст.
// Временно 2 ч для Сервер/AUTO (был лимит 400 действий, сейчас 150). Вернуть: 1_800_000.
function outerTimeout(serverAccess: boolean) {
  // v0.9.6: 30 минут и без доступа к серверу — конвертация видео и большие архивы идут долго.
  return serverAccess ? 7_200_000 : 1_800_000
}

function isTimeout(failure: unknown) {
  return failure instanceof Error && failure.name === 'TimeoutError'
}

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireUser(event)
  const body = await readWorkspaceJson(event, 64 * 1024)
  // Сессию проверяем ещё раз: её могли закрыть, пока приходило тело запроса.
  const { user, tokenHash } = requireUser(event)
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const prompt = typeof record.content === 'string' ? record.content.trim() : ''
  const attachmentIds = record.attachments
  const hasFiles = Array.isArray(attachmentIds) && attachmentIds.length > 0
  if ((!hasFiles && prompt.length < 1) || prompt.length > 8000) {
    throw createError({ statusCode: 400, message: 'Введите сообщение длиной до 8 000 символов.' })
  }
  const project = record.project as ProjectMode | undefined
  if (project !== undefined && !projectModes.includes(project)) {
    throw createError({ statusCode: 400, message: 'Выберите режим работы с проектом.' })
  }
  const requestedModel = record.model as ModelChoice | undefined
  if (requestedModel !== undefined && !isModelChoice(requestedModel)) {
    throw createError({ statusCode: 400, message: 'Неизвестная модель.' })
  }
  const effort = record.effort as EffortChoice | undefined
  if (effort !== undefined && !effortChoices.includes(effort)) {
    throw createError({ statusCode: 400, message: 'Неизвестный уровень вовлечённости.' })
  }
  // Слеш-команды: команды панели выполняет браузер, навыки (/имя) раскрываются здесь, до вызова модели.
  const command = parseSlashCommand(prompt)
  if (command.kind === 'panel') {
    throw createError({ statusCode: 400, message: `Команда /${command.name} выполняется в панели, а не отправляется Claude. Обновите страницу.` })
  }
  if (command.kind === 'unknown') {
    throw createError({
      statusCode: 400,
      message: `Неизвестная команда /${command.name}. Список — /help. Чтобы отправить текст, начинающийся с «/», начните его с «//».`,
    })
  }
  // Сразу в фон: браузер сообщил, что не будет ждать ответа.
  const startInBackground = record.background === true
  // Права учётки проверяет сервер: режим, модель, глубина, дневной лимит.
  const { model } = enforcePermissions(user, { mode: project ?? 'chat', model: requestedModel, effort })

  const chat = findChat(user.id, getRouterParam(event, 'id'))
  const uploads = pendingUploads(chat.id, attachmentIds)
  if (activeChats.has(chat.id)) {
    throw createError({ statusCode: 409, message: 'Claude уже отвечает в этом чате.' })
  }
  // Всего 3 слота; остальным учёткам вместе — не больше 2, один всегда остаётся главной.
  if (activeChats.size >= 3 || (!user.primary && [...activeChats.values()].filter(primary => !primary).length >= 2)) {
    throw createError({ statusCode: 429, message: 'Сейчас идёт слишком много ответов. Дождитесь завершения одного из них.' })
  }
  // «Обычный чат» главной учётки: Shell от root в защищённом юните (файлы панели и ядро только для чтения).
  const chatServer = !project && user.primary
  // Монопольный доступ к серверу: команды от root выполняет только один чат за раз.
  const serverAccess = isShellMode(project) || chatServer
  if (serverAccess) {
    const holder = acquireServerLock(chat.id, user.id, String(project ?? 'chat'))
    if (holder) {
      const own = holder.userId === user.id
      let title = ''
      try { if (own) title = findChat(user.id, holder.chatId).title } catch { /* чат могли удалить */ }
      throw createError({
        statusCode: 409,
        message: 'Сервер занят: доступ к нему монопольный, и сейчас с ним работает '
          + (own ? (title ? `чат «${title}»` : 'другой ваш чат') : 'другая учётная запись')
          + '. Дождитесь окончания того ответа или выберите режим без доступа к серверу.',
      })
    }
  }
  activeChats.set(chat.id, user.primary)
  // Между enforcePermissions и этой строкой нет await — лимит не обойти параллельными запросами.
  const reservation = reserveAnswer(user.id)
  let runAssistant: typeof streamAssistant
  let history: ConversationLine[] | undefined
  // В истории чата остаётся то, что ввёл пользователь (/имя аргументы), а модель получает текст навыка.
  let modelPrompt = command.kind === 'skill' ? skillPrompt(command.skill, command.args) : command.text
  let modelBlocks: ModelBlock[] = []
  try {
    const assistant = await prepareAssistant()
    if (!assistant.ready) {
      throw createError({ statusCode: 503, message: 'Подключение к Claude ещё не настроено. Администратор может сделать это в Настройках → «Подключение».' })
    }
    if (project && assistant.mode === 'demo') {
      throw createError({ statusCode: 403, message: 'Подключите Claude для работы с проектом.' })
    }
    if (event.node.res.destroyed && !startInBackground) {
      throw createError({ statusCode: 499, message: 'Соединение прервано.' })
    }
    runAssistant = assistant.run
    if (assistant.mode === 'subscription' || (assistant.mode === 'claude' && !chat.claude_session_id)) {
      history = recentChatContext(chat.id)
    }
    // Файлы для модели готовятся уже в ответе (answer): поток открыт, и браузер видит этапы подготовки.
    const messageId = recordMessage(chat.id, 'user', prompt, undefined, uploads.map(file => file.name).join(', '))
    linkAttachments(uploads.map(file => file.id), messageId)
    if (serverAccess) markServerAccess(chat.id)
    saveChatSettings(user.id, chat.id, { mode: project ?? 'chat', model: requestedModel ?? '', effort: effort ?? 'low' })
  } catch (error) {
    releaseAnswer(reservation)
    activeChats.delete(chat.id)
    if (serverAccess) releaseServerLock(chat.id)
    throw error
  }

  // Ответ работает на сервере сам по себе. Соединение браузера — только подписка на его поток:
  // обрыв не останавливает ответ сразу (см. active-runs.ts), а после «В фон» не останавливает вовсе.
  const abort = new AbortController()
  let timedOut = false
  let stoppedByUser = false
  let lostClient = false
  let partial = ''
  const shared: string[] = []
  const run = registerRun(chat.id, user.id, tokenHash, String(project ?? 'chat'), (reason) => {
    if (reason === 'disconnect') lostClient = true
    else stoppedByUser = true
    abort.abort()
  })
  const send = (frame: RunFrame) => run.emit(frame)
  const timeout = setTimeout(() => {
    timedOut = true
    abort.abort()
  }, outerTimeout(serverAccess))

  /** v0.9.7: копия в папку учётки и сжатие картинок — с этапами в потоке ответа (кадры stage). */
  async function prepareFiles() {
    if (!uploads.length) return
    send({ type: 'stage', text: 'Готовим файлы…' })
    // Без доступа к серверу файл копируется в область учётки, папка сразу выдаётся этому чату (v0.9.6).
    const owner = { primary: user.primary, username: user.username }
    const place = serverAccess || project ? undefined : async (row: { chat_id: string; path: string; name: string }) => {
      const placed = await placeUpload(owner, chat.id, row.path, row.name)
      addChatFolder(chat.id, placed.folder)
      return placed.path
    }
    const prepared = await attachmentsForModel(uploads, serverAccess, place, {
      onStage: text => send({ type: 'stage', text }),
      signal: abort.signal,
    }, {
      // v0.9.8: архив сервер готовит сам; папка с результатом выдаётся «Обычному чату» без подтверждения —
      // она в области учётки, и файлы в ней пользователь прислал сам.
      owner,
      grant: project ? undefined : (dir) => { addChatFolder(chat.id, dir) },
      toolsHint: project ? '(инструментом Read по полному пути)' : '(FolderRead, size: full)',
    })
    abort.signal.throwIfAborted()
    modelBlocks = prepared.blocks
    modelPrompt = (modelPrompt || 'Посмотри приложенные файлы.') + '\n\n' + prepared.note
    send({ type: 'stage', text: 'Файлы готовы, передаём их Claude…' })
  }

  async function answer() {
    try {
      await prepareFiles()
      const request: Parameters<typeof streamAssistant>[0] = {
        prompt: modelPrompt,
        attachments: modelBlocks,
        shareFile: (path, name) => {
          try {
            const file = shareServerFile(chat.id, path, name)
            shared.push(file.id)
            send({ type: 'file', attachment: file })
            return `Файл «${file.name}» (${file.size} байт) отдан пользователю: в чате появилась карточка для скачивания.`
          } catch (error) {
            return 'Не удалось отдать файл: ' + (error instanceof Error ? error.message : 'ошибка') + '.'
          }
        },
        sessionId: chat.claude_session_id ?? undefined,
        history,
        signal: abort.signal,
        onDelta: (text) => {
          if (partial.length < 200_000) partial += text
          send({ type: 'delta', text })
        },
        project,
        model,
        effort,
        agent: agentForChat(user.id, chat.agent_id),
        chatServer,
        // «Обычный чат»: обновление панели по праву учётки и доверенные папки этого чата.
        panelUpdate: !project && canUpdatePanel(user),
        // Встроенный браузер: в нём сессии владельца, поэтому только главная учётка и только там, где есть доступ к серверу.
        browser: user.primary && serverAccess,
        folders: project ? undefined : {
          owner: { primary: user.primary, username: user.username },
          list: () => listChatFolders(chat.id),
          add: (folder) => { addChatFolder(chat.id, folder) },
        },
        onModel: name => send({ type: 'meta', model: name }),
        onUsage: (usage) => {
          try { recordUsage(user.id, chat.id, String(project ?? 'chat'), usage) } catch { /* статистика не должна ломать ответ */ }
          const sum = (key: 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'costUsd') =>
            usage.entries.reduce((total, entry) => total + entry[key], 0)
          send({
            type: 'usage',
            inputTokens: sum('inputTokens') + sum('cacheReadTokens') + sum('cacheWriteTokens'),
            outputTokens: sum('outputTokens'),
            costUsd: sum('costUsd'),
            durationMs: usage.durationMs,
          })
        },
        onToolUse: (tool, detail) => send({ type: 'tool', tool, detail }),
        // Подтверждения нужны во всех режимах: в «Обычном чате» их спрашивают веб и коннекторы.
        approveDiagnostic: createProjectApprover(tokenHash, user.id, abort.signal, send),
        // Коннекторы — аккаунты владельца подписки: в «Обычном чате» только для администраторов
        // (обычные учётки по умолчанию имеют только этот режим). В режимах проекта — как раньше.
        connectors: project || user.role === 'admin' ? {
          allowed: (server, tool) => connectorAlwaysAllowed(user.id, server, tool),
          remember: (server, tool) => allowConnectorAlways(user.id, server, tool),
        } : undefined,
      }
      let result: Awaited<ReturnType<typeof streamAssistant>>
      try {
        result = await runAssistant(request)
      } catch (failure) {
        // п. 5.2: сессия «отравлена» картинками или длиной истории — каждый следующий запрос
        // будет отклонён. Сбрасываем её и один раз повторяем с текстовой историей чата.
        const canRetry = failure instanceof AssistantApiError && poisonsSession(failure.kind)
          && Boolean(request.sessionId) && !partial.trim() && !shared.length && !abort.signal.aborted
        if (!canRetry) throw failure
        console.warn(`[chat ${chat.id}] сессия сброшена после ошибки API (${failure.kind}): ${failure.detail}`)
        resetChatSession(chat.id)
        // Текущее сообщение пользователя уже записано — в историю его не дублируем.
        const context = recentChatContext(chat.id)
        if (context.at(-1)?.role === 'user') context.pop()
        result = await runAssistant({ ...request, sessionId: undefined, history: context })
      }
      abort.signal.throwIfAborted()
      const answerId = recordMessage(chat.id, 'assistant', result.text, result.sessionId)
      linkAttachments(shared, answerId)
      send({ type: 'done' })
    } catch (failure) {
      const limitMessage = failure instanceof AssistantLimitError ? failure.message : ''
      const expired = timedOut || isTimeout(failure)
      // п. 5.1: настоящая причина — в журнал панели (journalctl -u claude-workspace).
      const apiFailure = failure instanceof AssistantApiError ? failure : null
      if (!stoppedByUser && !expired && !lostClient && !limitMessage) {
        const detail = apiFailure ? `${apiFailure.kind}: ${apiFailure.detail}`
          : (failure instanceof Error ? failure.message : String(failure)).slice(0, 500)
        console.warn(`[chat ${chat.id}] ответ не получен — ${detail}`)
      }
      let apiMessage = ''
      if (apiFailure) {
        apiMessage = apiFailure.message
        if (poisonsSession(apiFailure.kind)) {
          // Даже если повтор не помог — следующее сообщение не упрётся в ту же сессию.
          try { resetChatSession(chat.id) } catch { /* ignore */ }
          apiMessage += ' Сессия чата сброшена: следующее сообщение уйдёт с текстовой историей без картинок. Если ошибка повторится, уменьшите вложения или начните новый чат.'
        }
      }
      // Сохраняем всё, что Claude успел написать и отдать, при любой ошибке, а не только при остановке.
      if (partial.trim() || shared.length) {
        const note = stoppedByUser ? 'ответ остановлен пользователем'
          : expired ? 'ответ прерван по времени'
            : limitMessage ? 'ответ прерван: достигнут лимит'
              : lostClient ? 'ответ прерван: браузер отключился, а ответ не был переведён в фон'
                : abort.signal.aborted ? 'ответ прерван' : 'ответ прерван из-за ошибки'
        try {
          const text = partial.trimEnd() ? partial.trimEnd() + '\n\n' : ''
          linkAttachments(shared, recordMessage(chat.id, 'assistant', text + '_(' + note + ')_'))
        } catch {
          try { dropUnlinked(shared) } catch { /* ignore */ }
        }
      }
      if (stoppedByUser) {
        send({ type: 'stopped' })
      } else {
        send({
          type: 'error',
          saved: Boolean(partial.trim() || shared.length),
          message: limitMessage || (expired
            ? 'Claude не успел ответить за отведённое время. Попросите продолжить или упростите вопрос.'
            : lostClient ? 'Ответ остановлен: браузер отключился больше чем на 2 минуты.'
              : apiMessage || 'Ответ Claude не удалось получить. Проверьте подключение и попробуйте ещё раз.'),
        })
      }
    } finally {
      clearTimeout(timeout)
      abort.abort()
      activeChats.delete(chat.id)
      if (serverAccess) releaseServerLock(chat.id)
      run.finish()
    }
  }

  // Подписываем этот запрос на поток ответа, затем запускаем сам ответ.
  let detach: (() => void) | null = null
  let closed = false
  let heartbeat: ReturnType<typeof setInterval> | undefined
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const finish = () => {
        if (closed) return
        closed = true
        clearInterval(heartbeat)
        try { controller.close() } catch { /* уже закрыт */ }
      }
      detach = run.attach((line) => {
        if (!closed) controller.enqueue(encoder.encode(line))
      }, finish)
      heartbeat = setInterval(() => {
        if (!closed && (controller.desiredSize ?? 0) > 0) controller.enqueue(encoder.encode('{"type":"ping"}\n'))
      }, 25_000)
    },
    cancel() {
      closed = true
      clearInterval(heartbeat)
      detach?.()
    },
  })
  event.node.res.once('close', () => detach?.())
  if (startInBackground) sendRunToBackground(chat.id, user.id)
  void answer()

  setResponseHeaders(event, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  })
  return sendStream(event, stream)
})
