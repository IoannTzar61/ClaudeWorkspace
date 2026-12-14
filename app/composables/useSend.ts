// Отправка сообщения, поток ответа, подтверждения и ответы в фоне (вынесено из app.vue в 0.9.7, шаг 1.2e).
// Общие данные (outgoing, projectRun, serverRuns…) остаются в app.vue и приходят сюда одним объектом;
// здесь живут только соединение с потоком, флаг остановки и опрос фоновых ответов.
import { ref } from 'vue'
import { errorText, failedRequest, request, RequestError } from '~/utils/api'
import type { ChatGroup } from '~/composables/useChatList'
import type { EffortChoice, ModelChoice } from '~/utils/agents'
import type { Chat, RunInfo, ServerLockInfo } from '~/utils/chat'
import type { PendingFile, ProjectMode } from '~/utils/composer'
import type { ApprovalScope, Attachment, DiagnosticApproval, Message, PendingApproval, ProjectRun, ToolStep } from '~/utils/messages'

export type ChatListResponse = { chats: Chat[]; groups?: ChatGroup[]; serverLock?: ServerLockInfo | null; runs?: RunInfo[] }
export type TurnUsage = { inputTokens: number; outputTokens: number; costUsd: number; durationMs: number }

export type Outgoing = {
  chatId: string
  content: string
  answer: string
  previousMessageIds: Set<string>
  files: Attachment[]
  shared: Attachment[]
  /** Подключились к уже идущему ответу (после перезагрузки страницы или с другого устройства). */
  attached?: boolean
  /** Ответ переведён в фон: доработает на сервере без браузера. */
  background?: boolean
  /** Этап подготовки файлов на сервере (v0.9.7): «Готовим файл 3 из 5: сжимаем картинку…». */
  stage?: string
}

type ReplyEvent =
  | { type: 'delta'; text: string }
  | { type: 'meta'; model: string }
  | ({ type: 'usage' } & TurnUsage)
  | ({ type: 'tool' } & ToolStep)
  | ({ type: 'approval' } & DiagnosticApproval)
  | { type: 'approval-result'; id: string; allowed: boolean }
  | { type: 'file'; attachment: Attachment }
  | { type: 'background' }
  | { type: 'stage'; text: string }

type StreamEvent = ReplyEvent
  | { type: 'done' }
  | { type: 'finished' }
  | { type: 'error'; message: string }
  | { type: 'stopped' }
  | { type: 'ping' }

type Value<T> = { value: T }
type Get<T> = { readonly value: T }

/** Что берётся из app.vue. Имена совпадают с именами в app.vue. */
export type SendContext = {
  session: Get<{ authenticated: boolean } | null>
  chats: Get<Chat[]>
  activeId: Get<string>
  messages: Get<Message[]>
  draft: Value<string>
  error: Value<string>
  commandNotice: Value<string>
  detailLoading: Get<boolean>
  canSend: Get<boolean>
  projectAvailable: Get<boolean>
  projectMode: Get<ProjectMode | ''>
  selectedModel: Get<ModelChoice>
  selectedEffort: Get<EffortChoice>
  readyFiles: Get<PendingFile[]>
  pendingByChat: Map<string, PendingFile[]>
  draftsByChat: Map<string, string>
  outgoing: Value<Outgoing | null>
  serverRuns: Value<RunInfo[]>
  backgroundBusy: Value<boolean>
  projectRun: Value<ProjectRun | null>
  activeProjectRun: Get<ProjectRun | null>
  serverLock: Value<ServerLockInfo | null>
  lastModel: Value<string>
  lastTurnUsage: Value<TurnUsage | null>
  /** Счётчики в app.vue — обычные числа, поэтому функцией: читается текущее значение. */
  workspaceVersion: () => number
  chatTitleVersion: () => number
  selectChat: (id: string) => Promise<unknown>
  replaceChatList: (response: ChatListResponse, requestedTitleVersion: number) => void
  expireSession: (caught: unknown) => boolean
  refreshLimits: () => Promise<unknown>
  scrollToLatest: (force?: boolean) => Promise<unknown>
  pendingList: (chatId: string) => PendingFile[]
  releasePreview: (file: PendingFile) => void
  isServerProjectMode: (mode: string) => boolean
  runSlashCommand: (text: string) => Promise<boolean>
}

export function useSend(ctx: SendContext) {
  const {
    session, chats, activeId, messages, draft, error, commandNotice, detailLoading, canSend, projectAvailable,
    projectMode, selectedModel, selectedEffort, readyFiles, pendingByChat, draftsByChat, outgoing, serverRuns,
    backgroundBusy, projectRun, activeProjectRun, serverLock, lastModel, lastTurnUsage, workspaceVersion,
    chatTitleVersion, selectChat, replaceChatList, expireSession, refreshLimits, scrollToLatest, pendingList,
    releasePreview, isServerProjectMode, runSlashCommand,
  } = ctx

  let streamController: AbortController | null = null
  const stopBusy = ref(false)
  let stopRequested = false
  const stoppedText = 'Ответ остановлен. То, что Claude успел написать, сохранено в истории; правки черновика, сделанные до остановки, остаются.'

  // ---------- Ответы в фоне ----------
  // Ответ идёт на сервере, браузер только смотрит. Здесь — значки в списке чатов,
  // переподключение к идущему ответу и уведомления, когда фоновый ответ закончился.

  let runsPoll: ReturnType<typeof setInterval> | undefined

  function runOf(chatId: string) {
    return serverRuns.value.find(run => run.chatId === chatId)
  }

  function notify(title: string, body: string, chatId: string) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    if (document.visibilityState === 'visible' && activeId.value === chatId) return
    try {
      const note = new Notification(title, { body, tag: 'cw-' + chatId })
      note.onclick = () => {
        window.focus()
        void selectChat(chatId)
        note.close()
      }
    } catch { /* уведомления недоступны */ }
  }

  function askNotifications() {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission().catch(() => undefined)
    }
  }

  function trackRuns(next: RunInfo[]) {
    const before = serverRuns.value
    serverRuns.value = next
    const title = (chatId: string) => chats.value.find(chat => chat.id === chatId)?.title || 'Чат'
    for (const run of before) {
      const now = next.find(item => item.chatId === run.chatId)
      if (!now && outgoing.value?.chatId !== run.chatId) {
        notify('Claude закончил ответ', title(run.chatId), run.chatId)
        // Фоновый ответ закончился в открытом чате, к которому мы не подключены, — перечитываем историю.
        if (activeId.value === run.chatId && !outgoing.value) void selectChat(run.chatId)
      } else if (now?.awaitingApproval && !run.awaitingApproval && outgoing.value?.chatId !== run.chatId) {
        notify('Claude ждёт подтверждения', title(run.chatId), run.chatId)
      }
    }
    // Пока есть фоновые ответы, к которым вкладка не подключена, периодически сверяемся с сервером.
    const unattached = next.some(run => outgoing.value?.chatId !== run.chatId)
    if (unattached && !runsPoll) {
      runsPoll = setInterval(() => { void pollRuns() }, 10_000)
    } else if (!unattached && runsPoll) {
      clearInterval(runsPoll)
      runsPoll = undefined
    }
    // Открытый чат отвечает на сервере, а вкладка этого не видит — подключаемся.
    if (activeId.value && runOf(activeId.value) && !outgoing.value && !detailLoading.value) void attachToRun(activeId.value)
  }

  async function pollRuns() {
    if (!session.value?.authenticated) return
    const version = workspaceVersion()
    const titleVersion = chatTitleVersion()
    try {
      const list = await request<ChatListResponse>('/api/chats')
      if (version === workspaceVersion()) replaceChatList(list, titleVersion)
    } catch (caught) {
      expireSession(caught)
    }
  }

  async function sendToBackground() {
    const pending = outgoing.value
    if (!pending || pending.background || backgroundBusy.value) return
    backgroundBusy.value = true
    askNotifications()
    try {
      const result = await request<{ background: boolean }>('/api/chats/' + encodeURIComponent(pending.chatId) + '/background', 'POST')
      if (result.background && outgoing.value === pending) pending.background = true
    } catch (caught) {
      if (!expireSession(caught)) error.value = errorText(caught, 'Не удалось перевести ответ в фон. Попробуйте ещё раз.')
    } finally {
      backgroundBusy.value = false
    }
  }

  /** Обработчик событий потока ответа: общий для нового сообщения и переподключения. */
  function replyHandler(chatId: string, run: ProjectRun | null, version: number) {
    return (event: ReplyEvent) => {
      const pending = outgoing.value
      if (version !== workspaceVersion() || pending?.chatId !== chatId) return
      if (event.type === 'stage') pending.stage = event.text
      // Claude начал писать или действовать — подготовка закончена.
      else if (event.type === 'delta' || event.type === 'tool') pending.stage = ''
      if (event.type === 'delta') pending.answer += event.text
      else if (event.type === 'file') pending.shared.push(event.attachment)
      else if (event.type === 'background') pending.background = true
      else if (event.type === 'meta' && event.model) lastModel.value = event.model
      else if (event.type === 'usage') lastTurnUsage.value = {
        inputTokens: event.inputTokens, outputTokens: event.outputTokens, costUsd: event.costUsd, durationMs: event.durationMs,
      }
      if (run) {
        if (event.type === 'tool') {
          run.steps.push({ tool: event.tool, detail: event.detail })
          if (run.steps.length > 150) run.steps.shift()
        } else if (event.type === 'approval' && !run.approvals.some(item => item.id === event.id)) {
          run.approvals.push({ ...event, busy: false, error: '' })
        } else if (event.type === 'approval-result') {
          run.approvals = run.approvals.filter(item => item.id !== event.id)
        }
      }
      if (activeId.value === chatId) void scrollToLatest()
    }
  }

  /** Подключиться к ответу, который уже идёт на сервере: показать написанное и продолжение. */
  async function attachToRun(chatId: string) {
    const info = runOf(chatId)
    if (!info || outgoing.value) return
    const version = workspaceVersion()
    const controller = new AbortController()
    outgoing.value = {
      chatId, content: '', answer: '', files: [], shared: [], attached: true, background: info.background,
      previousMessageIds: new Set(messages.value.map(message => message.id)),
    }
    // И в «Обычном чате»: там подтверждаются веб-запросы и коннекторы.
    projectRun.value = { chatId, steps: [], approvals: [] }
    const run = projectRun.value
    streamController = controller
    stopRequested = false
    stopBusy.value = false
    let failure = ''
    try {
      const response = await fetch('/api/chats/' + encodeURIComponent(chatId) + '/run', {
        headers: { Accept: 'application/x-ndjson' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!response.ok) throw await failedRequest(response)
      failure = await readReply(response, replyHandler(chatId, run, version))
    } catch (caught) {
      if (version !== workspaceVersion() || expireSession(caught)) return
      if (!(stopRequested && controller.signal.aborted) && !controller.signal.aborted)
        failure = 'Связь с идущим ответом прервалась. Ответ продолжается на сервере — откройте чат ещё раз.'
      else if (stopRequested) failure = stoppedText
    } finally {
      if (streamController === controller) {
        streamController = null
        stopBusy.value = false
      }
      if (run) run.approvals = []
      if (version === workspaceVersion() && outgoing.value?.chatId === chatId) outgoing.value = null
    }
    if (version !== workspaceVersion()) return
    void refreshLimits()
    await pollRuns()
    if (activeId.value === chatId) {
      await selectChat(chatId)
      if (failure && activeId.value === chatId) error.value = failure
    }
  }

  async function readReply(
    response: Response,
    onEvent: (event: ReplyEvent) => void,
  ) {
    if (!response.body) throw new Error('Missing response stream')
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let completed = false
    let streamError = ''
    const dispatch = (line: string) => {
      if (!line.trim()) return
      const event = JSON.parse(line) as StreamEvent
      if (event.type === 'done' || event.type === 'finished') completed = true
      else if (event.type === 'error') streamError = event.message
      else if (event.type === 'stopped') streamError = stoppedText
      else if (event.type !== 'ping') onEvent(event)
    }
    try {
      while (!completed && !streamError) {
        const { done, value } = await reader.read()
        buffer += decoder.decode(value, { stream: !done })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) dispatch(line)
        if (done) {
          dispatch(buffer)
          break
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined)
      reader.releaseLock()
    }
    if (!streamError && !completed) throw new Error('Incomplete response stream')
    return streamError
  }

  async function respondToApproval(approval: PendingApproval, allow: boolean, scope: ApprovalScope = 'once') {
    const run = activeProjectRun.value
    if (!run?.approvals.includes(approval) || approval.busy) return
    if (scope === 'turn' && (!allow || !approval.canTrust)) return
    if (scope === 'always' && (!allow || !approval.canAlways)) return
    const version = workspaceVersion()
    approval.busy = true
    approval.error = ''
    try {
      const response = await fetch('/api/project/approvals/' + encodeURIComponent(approval.id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scope === 'once' ? { allow } : { allow: true, scope }),
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!response.ok) throw await failedRequest(response)
      if (version === workspaceVersion()) run.approvals = run.approvals.filter(item => item.id !== approval.id)
    } catch (caught) {
      if (version !== workspaceVersion() || expireSession(caught) || !run.approvals.includes(approval)) return
      approval.error = caught instanceof RequestError && [404, 409, 410].includes(caught.status)
        ? 'Запрос уже закрыт или истёк.'
        : 'Не удалось отправить решение. Попробуйте ещё раз.'
    } finally {
      approval.busy = false
    }
  }

  async function sendMessage() {
    const typed = draft.value.trim()
    if (activeId.value && typed.startsWith('/') && !typed.startsWith('//') && await runSlashCommand(typed)) return
    commandNotice.value = ''
    if (!canSend.value) return
    const chatId = activeId.value
    const content = draft.value.trim()
    const project = projectAvailable.value ? projectMode.value : ''
    const version = workspaceVersion()
    const controller = new AbortController()
    const sending = readyFiles.value.slice()
    const files = sending.map(file => file.attachment!)
    outgoing.value = {
      chatId,
      content,
      answer: '',
      previousMessageIds: new Set(messages.value.map(message => message.id)),
      files,
      shared: [],
      stage: files.length ? 'Передаём файлы на сервер…' : '',
    }
    pendingByChat.set(chatId, pendingList(chatId).filter(file => !sending.includes(file)))
    const current = chats.value.find(chat => chat.id === chatId)
    if (current) current.settings = { mode: project || 'chat', model: selectedModel.value, effort: selectedEffort.value }
    projectRun.value = { chatId, steps: [], approvals: [] }
    const run = projectRun.value
    streamController = controller
    stopRequested = false
    stopBusy.value = false
    draftsByChat.delete(chatId)
    draft.value = ''
    error.value = ''
    void scrollToLatest(true)

    let failure = ''
    let accepted = false
    let keepDraft = false
    try {
      const response = await fetch('/api/chats/' + encodeURIComponent(chatId) + '/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
        body: JSON.stringify({
          content,
          ...(files.length ? { attachments: files.map(file => file.id) } : {}),
          ...(project ? { project } : {}),
          ...(selectedModel.value ? { model: selectedModel.value } : {}),
          effort: selectedEffort.value,
        }),
        credentials: 'same-origin',
        signal: controller.signal,
      })
      if (!response.ok) throw await failedRequest(response)
      accepted = true
      if (isServerProjectMode(project)) {
        // Сервер занят этим чатом до конца ответа; после ответа список чатов обновится с сервера.
        serverLock.value = { chatId, mode: project, since: new Date().toISOString() }
        const listed = chats.value.find(chat => chat.id === chatId)
        if (listed) listed.serverAccess = true
      }
      failure = await readReply(response, replyHandler(chatId, run, version))
    } catch (caught) {
      if (version !== workspaceVersion() || expireSession(caught)) return
      // Сервер не принял сообщение (в том числе при обрыве сети) — текст и файлы возвращаются в поле ввода.
      keepDraft = !accepted
      failure = stopRequested && controller.signal.aborted ? stoppedText : errorText(caught, accepted
        ? 'Соединение прервалось во время ответа. Ответ продолжается на сервере ещё 2 минуты (а в фоне — до конца): откройте чат снова, чтобы подключиться к нему.'
        : 'Не удалось отправить сообщение. Проверьте соединение.')
    } finally {
      if (streamController === controller) {
        streamController = null
        stopBusy.value = false
      }
      if (run) run.approvals = []
      if (version === workspaceVersion()) outgoing.value = null
    }
    // Ответ потратил часть лимита — обновляем индикатор (сервер уже сбросил кэш).
    if (version === workspaceVersion()) void refreshLimits()
    if (version !== workspaceVersion()) return
    // Сообщение не приняли, а открыт уже другой чат — текст дождётся возвращения в этот.
    if (keepDraft && activeId.value !== chatId && !draftsByChat.get(chatId)) draftsByChat.set(chatId, content)
    // Сообщение не приняли — возвращаем файлы в поле ввода, иначе освобождаем превью.
    if (keepDraft) pendingList(chatId).unshift(...sending)
    else sending.forEach(releasePreview)
    try {
      const titleVersion = chatTitleVersion()
      const list = await request<ChatListResponse>('/api/chats')
      if (version !== workspaceVersion()) return
      replaceChatList(list, titleVersion)
    } catch (caught) {
      if (version !== workspaceVersion() || expireSession(caught)) return
      failure ||= 'Не удалось обновить список чатов.'
    }
    if (activeId.value === chatId) {
      await selectChat(chatId)
      if (keepDraft && activeId.value === chatId && version === workspaceVersion() && !draft.value) draft.value = content
      if (failure && activeId.value === chatId && version === workspaceVersion()) error.value = failure
    }
  }

  async function stopReply() {
    const controller = streamController
    const chatId = outgoing.value?.chatId
    if (!controller || !chatId || stopBusy.value) return
    stopBusy.value = true
    stopRequested = true
    // Сервер штатно останавливает ответ и сохраняет написанное. Если он не ответил,
    // через 5 секунд просто рвём соединение — сервер остановится по обрыву.
    const fallback = setTimeout(() => controller.abort(), 5000)
    try {
      const response = await fetch('/api/chats/' + encodeURIComponent(chatId) + '/stop', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!response.ok) throw await failedRequest(response)
      const result = await response.json() as { stopped?: boolean }
      if (!result.stopped) {
        clearTimeout(fallback)
        controller.abort()
      }
    } catch (caught) {
      clearTimeout(fallback)
      if (expireSession(caught)) return
      controller.abort()
    }
  }

  /** Выход из учётки (clearWorkspace): оборвать поток и перестать опрашивать фоновые ответы. */
  function resetSend() {
    streamController?.abort()
    streamController = null
    if (runsPoll) clearInterval(runsPoll)
    runsPoll = undefined
  }

  /** Закрытие страницы: оборвать поток. */
  function abortStream() {
    streamController?.abort()
  }

  return {
    stopBusy, runOf, trackRuns, sendToBackground, attachToRun, respondToApproval, sendMessage, stopReply,
    resetSend, abortStream,
  }
}
