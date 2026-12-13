<script setup lang="ts">
type Chat = {
  id: string
  title: string
  updatedAt: string | number
  groupId?: string | null
  serverAccess?: boolean
  agentId?: string | null
  pinned?: boolean
  settings?: ChatSettings | null
}
type ChatSettings = { mode: AccessMode; model: ModelChoice; effort: EffortChoice }
type Agent = {
  id: string; name: string; icon: string; description: string; instructions: string
  mode: AccessMode; model: ModelChoice; effort: EffortChoice; mainChatId: string | null; createdAt: string; updatedAt: string
}
type AgentForm = Pick<Agent, 'name' | 'icon' | 'description' | 'instructions' | 'mode' | 'model' | 'effort'>

type ChatGroup = { id: string; name: string }
type ChatSection = { id: string; name: string; chats: Chat[] }
/** Кто держит монопольный доступ к серверу: chatId — свой чат, null — чужая учётка. */
type ServerLockInfo = { chatId: string | null; mode: string; since: string }
/** Ответ, который сейчас идёт на сервере (в том числе в фоне, без открытой вкладки). */
type RunInfo = { chatId: string; mode: string; since: string; background: boolean; awaitingApproval: boolean }
type ChatListResponse = { chats: Chat[]; groups?: ChatGroup[]; serverLock?: ServerLockInfo | null; runs?: RunInfo[] }
type ChatMenu = { kind: 'chat' | 'group' | 'agent'; id: string; moving?: boolean }
type NameDialog = { kind: 'group-create' | 'group-rename'; id: string }
type ConfirmState = { title: string; text: string; confirmLabel: string; run: () => Promise<void> }

type SystemDisk = { path: string; total: number; used: number; free: number }
type SystemInfo = {
  hostname: string
  uptime: number
  cpu: { count: number; model: string; load: number[] }
  memory: { total: number; available: number; used: number; swapTotal: number; swapUsed: number }
  disks: SystemDisk[]
  app: { uptime: number; rss: number; node: string; uid: number | null }
  files?: number | null
  checkedAt: string
}

type PlanWindow = { key: string; label: string; percent: number; resetsAt: string | null; severity: 'normal' | 'warning' | 'critical' }
type PlanLimits = {
  available: boolean
  plan: string | null
  windows: PlanWindow[]
  extra: { enabled: boolean; usedCents: number | null; limitCents: number | null } | null
  blockedUntil: string | null
  checkedAt: string | null
  error: string | null
}
type UsageTotals = { turns: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number }
type UsageReport = {
  mode: string
  limits: PlanLimits
  periods: { today: UsageTotals; week: UsageTotals; month: UsageTotals; all: UsageTotals }
  models: Array<UsageTotals & { model: string }>
  chats: Array<UsageTotals & { id: string; title: string }>
  days: Array<{ day: string; costUsd: number; tokens: number }>
}
type TurnUsage = { inputTokens: number; outputTokens: number; costUsd: number; durationMs: number }

type Attachment = {
  id: string
  name: string
  mime: string
  size: number
  kind: 'image' | 'pdf' | 'text' | 'other'
  direction?: 'in' | 'out'
}
// Файл, приложенный к ещё не отправленному сообщению.
type PendingFile = {
  key: string
  name: string
  size: number
  preview: string
  status: 'uploading' | 'ready' | 'error'
  error: string
  attachment?: Attachment
}

type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string | number
  attachments?: Attachment[]
}

type AccessMode = 'chat' | 'read' | 'edit' | 'server' | 'auto' | 'auto-full'
type AccessModel = 'opus' | 'sonnet' | 'haiku'
type Permissions = {
  modes: AccessMode[]
  models: AccessModel[]
  maxEffort: 'low' | 'medium' | 'high'
  dailyLimit: number
  usage: boolean
  server: boolean
  update: boolean
}
type WorkspaceUser = {
  id: string
  username: string
  displayName: string
  role: 'admin' | 'user'
  permissions: Permissions
  disabled: boolean
  createdAt: string
  lastLoginAt: string | null
  primary: boolean
  answersToday?: number
}

type Session = {
  authenticated: boolean
  ready: boolean
  /** Учёток ещё нет: ждём создания администратора по ссылке установщика. */
  setup?: boolean
  user?: WorkspaceUser
}

type AssistantStatus = {
  mode: 'claude' | 'demo' | 'subscription'
  ready: boolean
  defaultModel?: string | null
  /** Хост совместимого сервиса, если запросы идут не в api.anthropic.com. */
  provider?: string | null
}

/** '' — авто, алиас Claude или m:<id> — модель совместимого сервиса. */
type ModelChoice = '' | 'opus' | 'sonnet' | 'haiku' | `m:${string}`
type EffortChoice = 'low' | 'medium' | 'high'

type ProviderAuth = 'bearer' | 'x-api-key'
type ProviderSettings = {
  baseUrl: string; auth: ProviderAuth; model?: string
  opusModel?: string; sonnetModel?: string; haikuModel?: string; subagentModel?: string; compat?: boolean
}
type ProviderModel = { id: string; label: string; claude: boolean }

type ConnectionMode = Exclude<AssistantStatus['mode'], 'demo'>
type ConnectionStatus = AssistantStatus & {
  apiKeyConfigured: boolean
  subscriptionReady: boolean
  provider: ProviderSettings | null
}

type ProjectMode = 'read' | 'edit' | 'server' | 'auto' | 'auto-full'
type ToolStep = { tool: string; detail: string }
type DiagnosticApproval = { id: string; action: string; title?: string; description: string; canTrust?: boolean; canAlways?: boolean }
type ApprovalScope = 'once' | 'turn' | 'always'
type PendingApproval = DiagnosticApproval & { busy: boolean; error: string }
type ProjectRun = { chatId: string; steps: ToolStep[]; approvals: PendingApproval[] }

type ReplyEvent =
  | { type: 'delta'; text: string }
  | { type: 'meta'; model: string }
  | ({ type: 'usage' } & TurnUsage)
  | ({ type: 'tool' } & ToolStep)
  | ({ type: 'approval' } & DiagnosticApproval)
  | { type: 'approval-result'; id: string; allowed: boolean }
  | { type: 'file'; attachment: Attachment }
  | { type: 'background' }

type StreamEvent = ReplyEvent
  | { type: 'done' }
  | { type: 'finished' }
  | { type: 'error'; message: string }
  | { type: 'stopped' }
  | { type: 'ping' }

type TerminalEvent =
  | { type: 'start'; id: string }
  | { type: 'output'; text: string }
  | { type: 'exit'; ok: boolean }

class RequestError extends Error {
  /** Понятное пояснение сервера на русском, если он его прислал. */
  constructor(readonly status: number, readonly detail = '') {
    super('Request failed')
  }
}

async function failedRequest(response: Response): Promise<RequestError> {
  let detail = ''
  try {
    const body = await response.json() as { message?: unknown }
    // Сообщения для людей сервер пишет по-русски; служебные английские не показываем.
    if (typeof body.message === 'string' && /[а-яё]/i.test(body.message)) detail = body.message.slice(0, 300)
  } catch { /* тело не JSON */ }
  return new RequestError(response.status, detail)
}

const modelOptions: { value: ModelChoice; label: string; hint: string }[] = [
  { value: '', label: 'Модель: авто', hint: 'Модель по умолчанию для этого подключения' },
  { value: 'opus', label: 'Opus', hint: 'Opus — самая сильная модель, расходует лимит быстрее' },
  { value: 'sonnet', label: 'Sonnet', hint: 'Sonnet — баланс качества и расхода' },
  { value: 'haiku', label: 'Haiku', hint: 'Haiku — самая быстрая и экономная' },
]
const effortOptions: { value: EffortChoice; label: string }[] = [
  { value: 'low', label: 'Быстро' },
  { value: 'medium', label: 'Вдумчиво' },
  { value: 'high', label: 'Глубоко' },
]
const selectedModel = ref<ModelChoice>('')
const selectedEffort = ref<EffortChoice>('low')
const lastModel = ref('')
// Последняя фактически ответившая модель, иначе выбранная, иначе модель по умолчанию сервера.
const currentModelLabel = computed(() => lastModel.value
  || selectedModel.value
  || assistant.value?.defaultModel
  || '')
const markdownCache = new Map<string, string>()
function markdown(text: string): string {
  // Кэш, чтобы длинная история не перерисовывалась на каждый символ потока.
  let html = markdownCache.get(text)
  if (html === undefined) {
    html = renderMarkdown(text)
    if (markdownCache.size > 400) markdownCache.clear()
    markdownCache.set(text, html)
  }
  return html
}

const title = 'Claude Workspace'
const messageLimit = 8000
const chatTitleLimit = 120
useHead({
  title,
  htmlAttrs: { lang: 'ru' },
  meta: [
    { name: 'theme-color', content: '#172020' },
    // viewport-fit=cover — чтобы работали отступы env(safe-area-inset-*) на телефонах с вырезом.
    { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
  ],
})

const session = ref<Session | null>(null)
const assistant = ref<AssistantStatus | null>(null)
const sessionLoading = ref(true)
const loginBusy = ref(false)
const password = ref('')
const loginName = ref('')
const loginError = ref('')
const chats = ref<Chat[]>([])
const activeId = ref('')
const messages = ref<Message[]>([])
const draft = ref('')
const error = ref('')
const detailLoading = ref(false)
const listLoading = ref(false)
const createBusy = ref(false)
const sidebarOpen = ref(false)
// Скрытое левое меню на широком экране; запоминается в браузере.
const sidebarCollapsed = ref(false)
const groups = ref<ChatGroup[]>([])
const collapsedGroups = ref<string[]>([])
const chatMenu = ref<ChatMenu | null>(null)
const dragChatId = ref('')
const dropTarget = ref<string | null>(null)
const nameDialog = ref<HTMLDialogElement | null>(null)
const nameInput = ref<HTMLInputElement | null>(null)
const nameState = ref<NameDialog | null>(null)
const nameDraft = ref('')
const nameBusy = ref(false)
const nameError = ref('')
const confirmDialog = ref<HTMLDialogElement | null>(null)
const confirmState = ref<ConfirmState | null>(null)
const confirmBusy = ref(false)
const confirmError = ref('')
const planLimitsState = ref<PlanLimits | null>(null)
const usageReport = ref<UsageReport | null>(null)
const usageBusy = ref(false)
const usageError = ref('')
const lastTurnUsage = ref<TurnUsage | null>(null)
let limitsTimer: ReturnType<typeof setInterval> | undefined
const systemInfo = ref<SystemInfo | null>(null)
const systemBusy = ref(false)
const systemError = ref('')
const renameDialog = ref<HTMLDialogElement | null>(null)
const renameInput = ref<HTMLInputElement | null>(null)
const renameId = ref('')
const renameDraft = ref('')
const renameBusy = ref(false)
const renameError = ref('')
const connectionDialog = ref<HTMLDialogElement | null>(null)
const connection = ref<ConnectionStatus | null>(null)
const connectionMode = ref<ConnectionMode>('subscription')
const connectionBusy = ref<'load' | 'save' | null>(null)
const connectionError = ref('')
const connectionFeedback = ref('')
const apiKey = ref('')
// Совместимый сервис (0.9.4): форма — в components/ProviderSettings.vue.
const providerDraft = ref<ProviderSettings | null>(null)
const providerChanged = computed(() => connectionMode.value === 'claude'
  && JSON.stringify(providerDraft.value) !== JSON.stringify(connection.value?.provider ?? null))
const terminalId = ref('')
const terminalOutput = ref('')
const terminalRunning = ref(false)
const terminalInputBusy = ref(false)
const terminalInput = ref<HTMLInputElement | null>(null)
const terminalScreen = ref<HTMLElement | null>(null)
const confirmAccountSwitch = ref(false)
const terminalText = computed(() => terminalOutput.value
  .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
  .replace(/\r\n/g, '\n')
  .replace(/[^\P{Cc}\t\n]/gu, ''))
const authLink = computed(() => {
  // Claude Code may show a short label for a complete terminal hyperlink.
  const hyperlinks = Array.from(
    terminalOutput.value.matchAll(/\x1b\]8;[^\x07\x1b;]*;(https:\/\/[^\x07\x1b\r\n]+)(?:\x07|\x1b\\)/g),
    match => match[1]!,
  )
  const textLinks = Array.from(terminalText.value.matchAll(/https:\/\/[^\s<>"\\]+(?=\s)/g), match => match[0])
  for (const link of [...hyperlinks, ...textLinks]) {
    try {
      const url = new URL(link)
      if (['claude.ai', 'platform.claude.com', 'console.anthropic.com'].includes(url.host)
        && !url.username && !url.password && url.pathname === '/oauth/authorize'
        && (url.hash || url.search)) return url.href
    } catch { /* Continue looking for the link from Claude Code. */ }
  }
  return ''
})
const thread = ref<HTMLElement | null>(null)
const composer = ref<HTMLTextAreaElement | null>(null)
const copyLabel = ref('')
const outgoing = ref<{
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
} | null>(null)
const serverRuns = ref<RunInfo[]>([])
const backgroundBusy = ref(false)
const pendingByChat = reactive(new Map<string, PendingFile[]>())
const pendingFiles = computed(() => pendingByChat.get(activeId.value) ?? [])
const readyFiles = computed(() => pendingFiles.value.filter(file => file.status === 'ready' && file.attachment))
const uploading = computed(() => pendingFiles.value.some(file => file.status === 'uploading'))
const fileInput = ref<HTMLInputElement | null>(null)
const fileDropActive = ref(false)
const uploadLimit = 2 * 1024 * 1024 * 1024
const filesPerMessage = 10
let pendingKey = 0
const draftsByChat = new Map<string, string>()
const projectModes = reactive(new Map<string, ProjectMode>())
const projectRun = ref<ProjectRun | null>(null)
const projectMode = computed<ProjectMode | ''>({
  get: () => projectModes.get(activeId.value) ?? '',
  set: (mode) => {
    if (mode) projectModes.set(activeId.value, mode)
    else projectModes.delete(activeId.value)
  },
})
// ---------- Учётка и её права ----------
const currentUser = computed(() => session.value?.user ?? null)
const isAdmin = computed(() => currentUser.value?.role === 'admin')
const userPermissions = computed<Permissions | null>(() => currentUser.value?.permissions ?? null)
const modeLabels: Record<AccessMode, string> = {
  chat: 'Обычный чат',
  read: 'Читать проект',
  edit: 'Править черновик',
  server: 'Сервер (команды)',
  auto: 'AUTO (осторожный)',
  'auto-full': 'AUTO (полный, root)',
}
const allModeKeys = Object.keys(modeLabels) as AccessMode[]
// Показываем только то, что разрешено учётке. Сервер всё равно проверяет права сам.
const visibleModes = computed(() => allModeKeys
  .filter(mode => !userPermissions.value || userPermissions.value.modes.includes(mode))
  .map(mode => ({ value: mode === 'chat' ? '' as const : mode, label: modeLabels[mode] })))
// Модели совместимого сервиса (0.9.4): сервер отдаёт их только учёткам, которым разрешены все модели.
const providerModels = ref<ProviderModel[]>([])
const providerModelsLoaded = ref(false)
const providerModelOptions = computed(() => providerModels.value.map(model => ({
  value: ('m:' + model.id) as ModelChoice,
  label: model.id + (model.claude ? '' : ' · не Claude'),
  hint: (model.label !== model.id ? model.label + ' — ' : '') + 'модель сервиса ' + (assistant.value?.provider ?? '')
    + (model.claude ? '' : '. Не Claude: с инструментами агента может работать плохо.'),
})))
const visibleBaseModels = computed(() => modelOptions.filter((option) => {
  const allowed = userPermissions.value?.models
  if (!allowed) return true
  // «Авто» — модель по умолчанию, она может оказаться любой: только если разрешены все.
  return option.value ? allowed.includes(option.value as AccessModel) : allowed.length === 3
}))
const visibleModels = computed(() => [...visibleBaseModels.value, ...providerModelOptions.value])

async function loadProviderModels() {
  try {
    const response = await request<{ provider: string | null; models: ProviderModel[] }>('/api/models')
    providerModels.value = response.models
  } catch {
    providerModels.value = []
  } finally {
    providerModelsLoaded.value = true
  }
}
const effortRank = { low: 0, medium: 1, high: 2 } as const
const visibleEfforts = computed(() => effortOptions.filter(option =>
  !userPermissions.value || effortRank[option.value] <= effortRank[userPermissions.value.maxEffort]))
const canSeeUsage = computed(() => Boolean(isAdmin.value || userPermissions.value?.usage))
const canSeeServer = computed(() => Boolean(isAdmin.value || userPermissions.value?.server))
const dailyLimitNote = computed(() => {
  const limit = userPermissions.value?.dailyLimit ?? 0
  return limit > 0 && !isAdmin.value ? 'Лимит: ' + limit + ' ответов в сутки' : ''
})
const projectAvailable = computed(() => Boolean(assistant.value && assistant.value.mode !== 'demo' && visibleModes.value.length > 1))
// Если выбранное стало недоступно (права изменили или сохранённый выбор от другой учётки) — берём разрешённое.
watch([visibleModels, visibleEfforts, visibleModes, selectedModel, selectedEffort, projectMode], () => {
  // Пока список моделей сервиса не загружен, сохранённый выбор m:<id> не сбрасываем.
  const pendingProvider = !providerModelsLoaded.value && selectedModel.value.startsWith('m:')
  if (!pendingProvider && !visibleModels.value.some(option => option.value === selectedModel.value)) {
    selectedModel.value = visibleModels.value[0]?.value ?? ''
  }
  if (!visibleEfforts.value.some(option => option.value === selectedEffort.value)) {
    selectedEffort.value = visibleEfforts.value.at(-1)?.value ?? 'low'
  }
  if (projectMode.value && !visibleModes.value.some(option => option.value === projectMode.value)) projectMode.value = ''
}, { immediate: true })
const projectNotes: Record<ProjectMode, string> = {
  read: 'Claude читает исходники панели, ничего не меняет.',
  edit: 'Правки сохраняются в черновике, рабочая версия не меняется.',
  server: 'Каждую команду нужно подтвердить. Правки файлов идут в черновик.',
  auto: 'Команды только для чтения выполняются сразу, остальные — после подтверждения.',
  'auto-full': 'Все команды выполняются от root без подтверждения и пишутся в журнал.',
}
const serverLock = ref<ServerLockInfo | null>(null)
const isServerProjectMode = (mode: string) => mode === 'server' || mode === 'auto' || mode === 'auto-full'
const projectNote = computed(() => {
  if (!projectAvailable.value || !projectMode.value) return ''
  const note = projectNotes[projectMode.value]
  return isServerProjectMode(projectMode.value)
    ? note + ' Доступ к серверу монопольный: пока идёт ответ, другие чаты с сервером работать не смогут.'
    : note
})
// Сервер занят другим чатом — предупреждаем до отправки, сервер всё равно откажет сам.
const serverBusyNote = computed(() => {
  const lock = serverLock.value
  if (!lock || !projectMode.value || !isServerProjectMode(projectMode.value) || lock.chatId === activeId.value) return ''
  const title = lock.chatId ? chats.value.find(chat => chat.id === lock.chatId)?.title : ''
  return '⚠ Сервер занят: с ним сейчас работает ' + (lock.chatId ? (title ? 'чат «' + title + '»' : 'другой ваш чат') : 'другая учётная запись')
    + '. Дождитесь окончания того ответа или выберите режим без доступа к серверу.'
})
const modelHint = computed(() => visibleModels.value.find(option => option.value === selectedModel.value)?.hint ?? 'Модель Claude')
const activeProjectRun = computed(() => projectRun.value?.chatId === activeId.value ? projectRun.value : null)
const waitingApprovalChat = computed(() => {
  const run = projectRun.value
  return run && run.chatId !== activeId.value && run.approvals.length ? run.chatId : ''
})
const projectToolLabels: Partial<Record<string, string>> = {
  Read: 'Чтение файла',
  Glob: 'Поиск файлов',
  Grep: 'Поиск по тексту',
  Edit: 'Правка черновика',
  Write: 'Запись в черновик',
  Diagnostics: 'Диагностика',
  Shell: 'Команда',
  ShareFile: 'Отдача файла',
  PanelUpdate: 'Обновление панели',
  RequestFolder: 'Запрос доступа к папке',
  FolderList: 'Содержимое папки',
  FolderRead: 'Чтение файла',
  FolderWrite: 'Запись файла',
  FolderEdit: 'Правка файла',
  FolderMove: 'Перенос файла',
  FolderDelete: 'Удаление',
  Skill: 'Навык',
  Connector: 'Коннектор',
  WebFetch: 'Страница в интернете',
  WebSearch: 'Поиск в интернете',
}
const diagnosticLabels: Partial<Record<string, string>> = {
  services: 'Проверить состояние служб',
  disk: 'Проверить место на диске',
  shell: 'Выполнить команду на сервере',
}
function approvalTitle(approval: DiagnosticApproval) {
  return approval.title || diagnosticLabels[approval.action] || 'Подтверждение действия'
}
const activeChat = computed(() => chats.value.find(chat => chat.id === activeId.value))
// Закреплённые, затем группы по алфавиту, затем «Без группы». Без групп — один общий список, как раньше.
const pinnedSection = 'pinned'
const chatSections = computed<ChatSection[]>(() => {
  const known = new Set(groups.value.map(group => group.id))
  const unpinned = chats.value.filter(chat => !chat.pinned)
  const sections: ChatSection[] = groups.value.map(group => ({
    id: group.id,
    name: group.name,
    chats: unpinned.filter(chat => chat.groupId === group.id),
  }))
  const loose = unpinned.filter(chat => !chat.groupId || !known.has(chat.groupId))
  if (loose.length || !sections.length) sections.push({ id: '', name: sections.length ? 'Без группы' : 'Чаты', chats: loose })
  const pinned = chats.value.filter(chat => chat.pinned)
  if (pinned.length) sections.unshift({ id: pinnedSection, name: 'Закреплённые', chats: pinned })
  return sections
})
const activeOutgoing = computed(() => {
  const pending = outgoing.value
  return pending && pending.chatId === activeId.value ? pending : null
})
const showOutgoingUser = computed(() => {
  const pending = activeOutgoing.value
  return Boolean(pending && !pending.attached && !messages.value.some(message =>
    message.role === 'user' && message.content === pending.content && !pending.previousMessageIds.has(message.id)))
})
const canSend = computed(() => Boolean(activeId.value && (draft.value.trim() || readyFiles.value.length)
  && !uploading.value && assistant.value?.ready
  && draft.value.length <= messageLimit && !outgoing.value && !detailLoading.value))
const connectionNeedsAttention = computed(() => assistant.value && assistant.value.mode !== 'demo' && !assistant.value.ready)
const canSaveConnection = computed(() => {
  const current = connection.value
  if (!current || current.mode === 'demo' || connectionBusy.value || terminalRunning.value) return false
  const newKey = apiKey.value.trim().length > 0
  if (connectionMode.value === 'claude' && !current.apiKeyConfigured && !newKey) return false
  return connectionMode.value !== current.mode || (connectionMode.value === 'claude' && newKey) || providerChanged.value
})
const statusLabel = computed(() => {
  if (!assistant.value) return 'Проверяем подключение'
  if (assistant.value.mode === 'subscription') {
    return assistant.value.ready ? 'Claude по подписке' : 'Нужен вход в Claude'
  }
  if (assistant.value.mode === 'demo') return assistant.value.ready ? 'Демо-режим' : 'Демо недоступно'
  if (assistant.value.provider) return assistant.value.ready ? 'API: ' + assistant.value.provider : 'Нужен ключ сервиса'
  return assistant.value.ready ? 'Claude через API' : 'Нужен API-ключ'
})
const prompts = [
  { label: 'Разобрать задачу', text: 'Помоги разобрать задачу и выделить первые шаги: ' },
  { label: 'Объяснить код', text: 'Объясни, как работает этот код: ' },
  { label: 'Проверить текст', text: 'Помоги улучшить этот текст: ' },
]
const dateFormatter = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' })
let detailVersion = 0
let workspaceVersion = 0
let connectionVersion = 0
let chatTitleVersion = 0
const renamedChatTitles = new Map<string, { title: string; version: number }>()
let streamController: AbortController | null = null
const stopBusy = ref(false)
let stopRequested = false
const stoppedText = 'Ответ остановлен. То, что Claude успел написать, сохранено в истории; правки черновика, сделанные до остановки, остаются.'
let terminalController: AbortController | null = null
let copyTimer: ReturnType<typeof setTimeout> | undefined

function formatDate(value: string | number) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateFormatter.format(date)
}

function errorText(caught: unknown, fallback: string) {
  if (caught instanceof RequestError) {
    // Сервер объяснил причину сам (нет прав, исчерпан лимит, неверный пароль…) — показываем её.
    if (caught.detail) return caught.detail
    if (caught.status === 429) return 'Слишком много попыток. Подождите минуту и попробуйте снова.'
    if (caught.status === 401) return 'Вход не подтверждён. Проверьте пароль или войдите снова.'
    if (caught.status === 403) return 'Это действие недоступно для вашей учётной записи.'
    if (caught.status === 404) return 'Не найдено: возможно, это уже удалили. Обновите страницу.'
    if (caught.status === 409) return 'Ответ для этого чата уже готовится. Обновите чат через минуту.'
    if (caught.status === 413) return 'Слишком большой объём данных.'
    if (caught.status === 400) return 'Сервер не принял данные. Проверьте введённое и попробуйте ещё раз.'
    if (caught.status === 502 || caught.status === 504) return 'Панель перезапускается или не отвечает. Подождите полминуты и повторите.'
    if (caught.status === 503) return 'Claude пока недоступен. Попробуйте немного позже.'
    if (caught.status >= 500) return 'Внутренняя ошибка панели. Повторите; если не пройдёт — попросите Claude посмотреть журнал службы.'
  } else if (caught instanceof TypeError) {
    return 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз — набранный текст сохранён.'
  }
  return fallback
}

async function request<T>(url: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET', data?: object) {
  const response = await fetch(url, {
    method,
    headers: method !== 'GET' ? { 'Content-Type': 'application/json' } : undefined,
    body: method !== 'GET' ? JSON.stringify(data ?? {}) : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw await failedRequest(response)
  return await response.json() as T
}

// Ползунок в левой панели показывается только во время прокрутки и гаснет после паузы.
const scrollbarTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()
function onSidebarScroll(event: Event) {
  // Меню «⋯» стоит на месте экрана (position: fixed), поэтому при прокрутке списка закрываем его.
  if (chatMenu.value && !(event.target instanceof Element && event.target.matches('.item-menu'))) chatMenu.value = null
  const list = event.currentTarget as HTMLElement
  list.classList.add('is-scrolling')
  clearTimeout(scrollbarTimers.get(list))
  scrollbarTimers.set(list, setTimeout(() => list.classList.remove('is-scrolling'), 900))
}

// Автопрокрутка не мешает читать: если пользователь отмотал вверх, поток его не дёргает.
const followLatest = ref(true)
function onThreadScroll() {
  const pane = thread.value
  if (pane) followLatest.value = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 120
}

async function scrollToLatest(force = false) {
  await nextTick()
  if (!thread.value || (!force && !followLatest.value)) return
  thread.value.scrollTop = thread.value.scrollHeight
  followLatest.value = true
}

function clearWorkspace() {
  for (const list of pendingByChat.values()) list.forEach(releasePreview)
  pendingByChat.clear()
  workspaceVersion++
  detailVersion++
  planLimitsState.value = null
  usageReport.value = null
  lastTurnUsage.value = null
  agents.value = []
  agentDialog.value?.close()
  cloud.value = null
  cloudDialog.value?.close()
  streamController?.abort()
  streamController = null
  outgoing.value = null
  serverRuns.value = []
  if (runsPoll) clearInterval(runsPoll)
  runsPoll = undefined
  backgroundBusy.value = false
  projectModes.clear()
  projectRun.value = null
  activeId.value = ''
  chats.value = []
  groups.value = []
  chatMenu.value = null
  nameDialog.value?.close()
  confirmDialog.value?.close()
  systemInfo.value = null
  renamedChatTitles.clear()
  renameDialog.value?.close()
  clearRenameForm()
  messages.value = []
  draft.value = ''
  draftsByChat.clear()
  searchQuery.value = ''
  expandedAgents.value = []
  error.value = ''
  assistant.value = null
  connectionDialog.value?.close()
  clearConnectionForm()
  detailLoading.value = false
  listLoading.value = false
  createBusy.value = false
  sidebarOpen.value = false
}

function expireSession(caught: unknown) {
  if (!(caught instanceof RequestError) || caught.status !== 401) return false
  clearWorkspace()
  session.value = { authenticated: false, ready: true }
  loginError.value = 'Сессия закончилась. Войдите снова.'
  return true
}

async function loadSession() {
  sessionLoading.value = true
  loginError.value = ''
  try {
    session.value = await request<Session>('/api/auth/session')
  } catch {
    loginError.value = 'Не удалось проверить сеанс. Попробуйте ещё раз.'
  } finally {
    sessionLoading.value = false
  }
  if (session.value?.authenticated) {
    void loadInstance()
    await Promise.all([loadAgents(), loadPrefs()]).then(loadWorkspace)
  }
}

async function loadWorkspace() {
  const version = workspaceVersion
  const statusVersion = connectionVersion
  const titleVersion = chatTitleVersion
  listLoading.value = true
  error.value = ''
  try {
    const [listResponse, statusResponse] = await Promise.all([
      request<ChatListResponse>('/api/chats'),
      request<AssistantStatus>('/api/status'),
    ])
    if (version !== workspaceVersion) return
    replaceChatList(listResponse, titleVersion)
    if (!assistant.value || statusVersion === connectionVersion) assistant.value = statusResponse
    void loadProviderModels()
    if (!activeId.value && chats.value[0]) await selectChat(chats.value[0].id)
  } catch (caught) {
    if (version === workspaceVersion && !expireSession(caught))
      error.value = errorText(caught, 'Не удалось загрузить рабочее пространство.')
  } finally {
    if (version === workspaceVersion) listLoading.value = false
  }
}

function clearConnectionForm() {
  stopClaudeTerminal()
  connectionVersion++
  connection.value = null
  apiKey.value = ''
  connectionBusy.value = null
  connectionError.value = ''
  connectionFeedback.value = ''
}

type SettingsTab = 'connection' | 'usage' | 'server' | 'access' | 'look' | 'cloud' | 'updates'
// Вкладки зависят от прав: подключение — только администратору, «Доступ» (свой пароль) и «Оформление» — всем.
const settingsTabs = computed(() => ([
  { key: 'connection', label: 'Подключение', show: isAdmin.value },
  { key: 'usage', label: 'Использование', show: canSeeUsage.value },
  { key: 'server', label: 'Сервер', show: canSeeServer.value },
  { key: 'access', label: 'Доступ', show: true },
  { key: 'cloud', label: 'Облако', show: Boolean(currentUser.value?.primary) },
  { key: 'look', label: 'Оформление', show: true },
  { key: 'updates', label: instance.value?.updateAvailable ? 'Обновления •' : 'Обновления', show: Boolean(currentUser.value?.primary || instance.value?.update) },
] as { key: SettingsTab; label: string; show: boolean }[]).filter(tab => tab.show))
const settingsTab = ref<SettingsTab>('connection')

// ---------- Экземпляр: первый вход, версия, обновления с GitHub, домен ----------
type InstanceOperation = { kind: string; state: 'running' | 'ok' | 'error'; message: string; at: string }
type InstanceStatus = {
  version: string
  manage: boolean
  /** Учётке можно проверять и ставить обновления (право «Обновлять панель»). */
  update?: boolean
  revision?: string | null
  origin?: string
  domain?: string | null
  repo?: string | null
  latest?: string | null
  updateAvailable?: boolean
  checkedAt?: string | null
  checkError?: string | null
  operation?: InstanceOperation | null
  tools?: boolean
}
const instance = ref<InstanceStatus | null>(null)
const instanceBusy = ref<'' | 'check' | 'update' | 'domain'>('')
const instanceError = ref('')
const domainInput = ref('')
let instanceTimer: ReturnType<typeof setTimeout> | undefined
let instanceSeenVersion = ''

const setupKey = ref('')
const setupPassword = ref('')
const setupPassword2 = ref('')
const setupBusy = ref(false)
const setupError = ref('')

/** Ключ первого входа забираем из адреса и сразу убираем из строки браузера и истории. */
function takeSetupKey() {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  const key = url.searchParams.get('key')
  if (!key) return
  setupKey.value = key
  url.searchParams.delete('key')
  window.history.replaceState(null, '', url.pathname + url.search + url.hash)
}

async function completeSetup() {
  if (setupBusy.value) return
  setupError.value = ''
  if ([...setupPassword.value].length < 12) { setupError.value = 'Пароль: от 12 символов.'; return }
  if (setupPassword.value !== setupPassword2.value) { setupError.value = 'Пароли не совпадают.'; return }
  setupBusy.value = true
  try {
    await request('/api/auth/setup', 'POST', { key: setupKey.value.trim(), password: setupPassword.value })
    setupPassword.value = ''
    setupPassword2.value = ''
    setupKey.value = ''
    try { localStorage.setItem('workspace-login', 'admin') } catch { /* приватный режим */ }
    session.value = await request<Session>('/api/auth/session')
    await Promise.all([loadAgents(), loadPrefs()])
    await loadWorkspace()
    void loadInstance()
    // Сразу показываем, где подключить Claude и указать домен.
    openSettings('connection')
  } catch (caught) {
    setupError.value = errorText(caught, 'Не удалось создать администратора.')
  } finally {
    setupBusy.value = false
  }
}

function scheduleInstancePoll(delay = 5000) {
  if (instanceTimer) clearTimeout(instanceTimer)
  instanceTimer = undefined
  if (instance.value?.operation?.state === 'running') instanceTimer = setTimeout(() => void loadInstance(), delay)
}

async function loadInstance() {
  if (!session.value?.authenticated) return
  try {
    const status = await request<InstanceStatus>('/api/instance')
    instance.value = status
    if (!instanceSeenVersion) instanceSeenVersion = status.version
    if (!domainInput.value && status.domain) domainInput.value = status.domain
  } catch {
    // Во время обновления панель перезапускается — просто спросим ещё раз.
  }
  scheduleInstancePoll()
}

const instanceRestarted = computed(() => Boolean(instance.value && instanceSeenVersion && instance.value.version !== instanceSeenVersion))

async function checkInstanceUpdates() {
  instanceBusy.value = 'check'
  instanceError.value = ''
  try {
    instance.value = await request<InstanceStatus>('/api/instance/check', 'POST')
  } catch (caught) {
    instanceError.value = errorText(caught, 'Не удалось проверить обновления.')
  } finally {
    instanceBusy.value = ''
  }
}

async function startInstanceUpdate() {
  const tag = instance.value?.latest
  if (!tag) return
  if (!window.confirm(`Установить версию ${tag}? Идущие ответы Claude доработают, затем панель перезапустится. Если что-то пойдёт не так, вернётся текущая версия.`)) return
  instanceBusy.value = 'update'
  instanceError.value = ''
  try {
    await request('/api/instance/update', 'POST', { tag })
    await loadInstance()
  } catch (caught) {
    instanceError.value = errorText(caught, 'Не удалось запустить обновление.')
  } finally {
    instanceBusy.value = ''
  }
}

async function changeDomain(useIp = false) {
  const domain = useIp ? '' : domainInput.value.trim().toLowerCase()
  if (!useIp && !domain) { instanceError.value = 'Впишите домен, например chat.example.ru'; return }
  const question = useIp
    ? 'Вернуть адрес по IP? После этого панель откроется по IP-адресу сервера, вход потребуется заново.'
    : `Перевести панель на https://${domain}/ ? A-запись домена уже должна указывать на этот сервер. После перевода войдите заново по новому адресу.`
  if (!window.confirm(question)) return
  instanceBusy.value = 'domain'
  instanceError.value = ''
  try {
    await request('/api/instance/domain', 'POST', { domain })
    await loadInstance()
  } catch (caught) {
    instanceError.value = errorText(caught, 'Не удалось сменить домен.')
  } finally {
    instanceBusy.value = ''
  }
}

function reloadPage() {
  window.location.reload()
}

function formatStamp(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
}

// ---------- Оформление: тема, размер шрифта, плотность ----------
type ThemeKey = 'system' | 'classic' | 'light' | 'dark' | 'graphite' | 'midnight' | 'forest' | 'sepia' | 'nord' | 'dracula' | 'contrast'
type Prefs = { theme: ThemeKey; fontSize: 'small' | 'normal' | 'large'; compact: boolean }
// Цвета превью: [боковая панель, текст панели, фон, карточка, акцент]
const themeOptions: { key: ThemeKey; label: string; note: string; swatch: [string, string, string, string, string] }[] = [
  { key: 'system', label: 'Как в системе', note: 'Классическая днём, тёмная — если на устройстве тёмный режим', swatch: ['#172020', '#eef4eb', '#141b19', '#f7f8f3', '#d8f46f'] },
  { key: 'classic', label: 'Классическая', note: 'Светлая с тёмным меню (прежняя)', swatch: ['#172020', '#eef4eb', '#f7f8f3', '#fff', '#d8f46f'] },
  { key: 'light', label: 'Светлая', note: 'Полностью светлая, для дня', swatch: ['#eef1ea', '#1c2622', '#f7f8f3', '#fff', '#2f7d4a'] },
  { key: 'dark', label: 'Тёмная', note: 'Тёмная с салатовым акцентом', swatch: ['#0f1513', '#eef4eb', '#141b19', '#1c2522', '#d8f46f'] },
  { key: 'graphite', label: 'Графит', note: 'Нейтральный серый, без оттенков', swatch: ['#151515', '#ececec', '#1c1c1c', '#262626', '#e0e0e0'] },
  { key: 'midnight', label: 'Полночь', note: 'Тёмно-синяя', swatch: ['#0b1220', '#e2e8f5', '#0f172a', '#16203a', '#60a5fa'] },
  { key: 'forest', label: 'Лес', note: 'Тёмная с зелёным', swatch: ['#0e1811', '#e6f2e3', '#132017', '#1b2a1f', '#7fd17f'] },
  { key: 'sepia', label: 'Сепия', note: 'Тёплая, мягкая для глаз', swatch: ['#3b2f22', '#f3ead6', '#f3ead6', '#fbf6ea', '#b5652b'] },
  { key: 'nord', label: 'Nord', note: 'Холодная пастельная', swatch: ['#272c36', '#eceff4', '#2e3440', '#3b4252', '#88c0d0'] },
  { key: 'dracula', label: 'Dracula', note: 'Фиолетовая', swatch: ['#1e1f29', '#f8f8f2', '#22232e', '#2b2d3a', '#bd93f9'] },
  { key: 'contrast', label: 'Контрастная', note: 'Чёрная с жёлтым, для плохого экрана или зрения', swatch: ['#000', '#fff', '#000', '#000', '#ffe600'] },
]
const prefs = ref<Prefs>({ theme: 'classic', fontSize: 'normal', compact: false })
const prefsError = ref('')
let darkQuery: MediaQueryList | null = null

function applyPrefs(value: Prefs, animate = false) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  let theme: string = value.theme
  if (theme === 'system') theme = darkQuery?.matches ? 'dark' : 'classic'
  if (animate) {
    root.classList.add('theme-switching')
    window.setTimeout(() => root.classList.remove('theme-switching'), 300)
  }
  if (theme === 'classic') delete root.dataset.theme
  else root.dataset.theme = theme
  if (value.fontSize === 'normal') delete root.dataset.font
  else root.dataset.font = value.fontSize
  if (value.compact) root.dataset.compact = '1'
  else delete root.dataset.compact
  try { localStorage.setItem('cw-prefs', JSON.stringify(value)) } catch { /* ignore */ }
}

async function loadPrefs() {
  try {
    prefs.value = await request<Prefs>('/api/prefs')
    applyPrefs(prefs.value)
  } catch { /* остаётся сохранённое в браузере */ }
}

async function updatePrefs(patch: Partial<Prefs>) {
  const previous = prefs.value
  prefs.value = { ...previous, ...patch }
  applyPrefs(prefs.value, true)
  prefsError.value = ''
  try {
    prefs.value = await request<Prefs>('/api/prefs', 'PUT', prefs.value)
  } catch (caught) {
    if (expireSession(caught)) return
    prefsError.value = 'Не удалось сохранить на сервере: выбор действует только в этом браузере.'
  }
}

// ---------- Доступ: свой пароль и учётки ----------
const passCurrent = ref('')
const passNext = ref('')
const passRepeat = ref('')
const passBusy = ref(false)
const passError = ref('')
const passDone = ref('')
const minPassword = 10

async function changeOwnPassword() {
  if (passBusy.value) return
  passError.value = ''
  passDone.value = ''
  if (passNext.value.length < minPassword) { passError.value = 'Новый пароль: не короче ' + minPassword + ' символов.'; return }
  if (passNext.value !== passRepeat.value) { passError.value = 'Повтор не совпадает с новым паролем.'; return }
  passBusy.value = true
  try {
    await request('/api/auth/change-pass', 'POST', { current: passCurrent.value, next: passNext.value })
    passCurrent.value = ''
    passNext.value = ''
    passRepeat.value = ''
    passDone.value = 'Пароль изменён. На других устройствах нужно будет войти заново.'
  } catch (caught) {
    if (!expireSession(caught)) passError.value = errorText(caught, 'Не удалось сменить пароль.')
  } finally {
    passBusy.value = false
  }
}

type UserForm = {
  id: string
  username: string
  displayName: string
  password: string
  role: 'admin' | 'user'
  disabled: boolean
  primary: boolean
  permissions: Permissions
}
const usersList = ref<WorkspaceUser[]>([])
const usersBusy = ref(false)
const usersError = ref('')
const userForm = ref<UserForm | null>(null)
const userFormBusy = ref(false)
const userFormError = ref('')
const userFormDone = ref('')
const permissionModes: { value: AccessMode; label: string; danger?: boolean }[] = [
  { value: 'read', label: 'Читать проект' },
  // «Править черновик», «Сервер», AUTO и AUTO root здесь не выдаются: они доступны только главной учётке.
  // Черновик панели общий, и применяет его главная учётка от root.
]
const permissionModels: { value: AccessModel; label: string }[] = [
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
]

function freshPermissions(): Permissions {
  return { modes: ['chat'], models: ['sonnet', 'haiku'], maxEffort: 'medium', dailyLimit: 0, usage: false, server: false, update: false }
}

async function refreshUsers() {
  if (usersBusy.value || !isAdmin.value) return
  usersBusy.value = true
  usersError.value = ''
  try {
    usersList.value = (await request<{ users: WorkspaceUser[] }>('/api/users')).users
  } catch (caught) {
    if (!expireSession(caught)) usersError.value = errorText(caught, 'Не удалось загрузить учётные записи.')
  } finally {
    usersBusy.value = false
  }
}

function startNewUser() {
  userFormError.value = ''
  userFormDone.value = ''
  userForm.value = { id: '', username: '', displayName: '', password: '', role: 'user', disabled: false, primary: false, permissions: freshPermissions() }
}

function editUser(user: WorkspaceUser) {
  userFormError.value = ''
  userFormDone.value = ''
  userForm.value = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    password: '',
    role: user.role,
    disabled: user.disabled,
    primary: user.primary,
    permissions: JSON.parse(JSON.stringify(user.permissions)) as Permissions,
  }
}

function toggleListItem<T>(list: T[], item: T, on: boolean) {
  const index = list.indexOf(item)
  if (on && index < 0) list.push(item)
  if (!on && index >= 0) list.splice(index, 1)
}

async function saveUserForm() {
  const form = userForm.value
  if (!form || userFormBusy.value) return
  userFormError.value = ''
  userFormDone.value = ''
  if (!form.id && form.password.length < minPassword) {
    userFormError.value = 'Пароль: не короче ' + minPassword + ' символов.'
    return
  }
  if (form.id && form.password && form.password.length < minPassword) {
    userFormError.value = 'Новый пароль: не короче ' + minPassword + ' символов. Оставьте поле пустым, чтобы не менять.'
    return
  }
  if (!form.permissions.models.length) {
    userFormError.value = 'Отметьте хотя бы одну модель.'
    return
  }
  userFormBusy.value = true
  const body: Record<string, unknown> = {
    displayName: form.displayName,
    role: form.role,
    permissions: form.permissions,
    ...(form.password ? { password: form.password } : {}),
  }
  try {
    if (form.id) {
      await request('/api/users/' + encodeURIComponent(form.id), 'PATCH', { ...body, disabled: form.disabled })
      userFormDone.value = 'Сохранено. Если менялся пароль или роль, учётке нужно будет войти заново.'
      form.password = ''
    } else {
      const created = await request<{ user: WorkspaceUser }>('/api/users', 'POST', { ...body, username: form.username })
      editUser(created.user)
      userFormDone.value = 'Учётная запись создана. Передайте логин и пароль владельцу.'
    }
    await refreshUsers()
    // Свою учётку тоже могли изменить — обновляем права в интерфейсе.
    session.value = await request<Session>('/api/auth/session')
  } catch (caught) {
    if (!expireSession(caught)) userFormError.value = errorText(caught, 'Не удалось сохранить учётную запись.')
  } finally {
    userFormBusy.value = false
  }
}

function confirmDeleteUser(user: WorkspaceUser) {
  openConfirm({
    title: 'Удалить учётную запись?',
    text: '«' + user.displayName + '» (' + user.username + ') будет удалена вместе со всеми её чатами и файлами. Статистика расхода останется. Если нужно просто закрыть доступ — лучше отключите учётку.',
    confirmLabel: 'Удалить',
    run: async () => {
      await request('/api/users/' + encodeURIComponent(user.id), 'DELETE')
      if (userForm.value?.id === user.id) userForm.value = null
      await refreshUsers()
    },
  })
}

function userSummary(user: WorkspaceUser) {
  if (user.role === 'admin') return 'Администратор · всё разрешено'
  const p = user.permissions
  const modes = p.modes.filter(mode => mode !== 'chat').map(mode => modeLabels[mode])
  return [
    modes.length ? 'чат + ' + modes.join(', ') : 'только чат',
    p.models.map(model => permissionModels.find(item => item.value === model)?.label ?? model).join('/'),
    p.dailyLimit ? p.dailyLimit + ' отв./сутки' : '',
  ].filter(Boolean).join(' · ')
}
// Самое заполненное окно лимитов — для значка на вкладке «Использование».
const headerLimit = computed(() => headerWindows.value.reduce<PlanWindow | null>(
  (top, item) => !top || item.percent > top.percent ? item : top, null))

function openSettings(tab: SettingsTab) {
  // Недоступная учётке вкладка — открываем первую доступную.
  settingsTab.value = settingsTabs.value.some(item => item.key === tab) ? tab : settingsTabs.value[0]?.key ?? 'access'
  if (!connectionDialog.value || connectionDialog.value.open) return
  passError.value = ''
  passDone.value = ''
  connectionDialog.value.showModal()
  void refreshConnection()
  void refreshUsage()
  void refreshSystem()
  void refreshUsers()
  void loadCloud()
  void loadInstance()
}

function openConnectionSettings() {
  openSettings('connection')
}

function openUsageSettings() {
  openSettings('usage')
}

function cancelConnectionSettings(event: Event) {
  if (connectionBusy.value === 'save') event.preventDefault()
}

function updateConnection(status: ConnectionStatus) {
  connection.value = status
  providerDraft.value = status.provider
  const provider = status.mode === 'claude' && status.provider ? new URL(status.provider.baseUrl).host : null
  assistant.value = { mode: status.mode, ready: status.ready, provider, defaultModel: status.provider?.model ?? assistant.value?.defaultModel }
  void loadProviderModels()
}

async function refreshConnection() {
  if (connectionBusy.value || terminalRunning.value || !isAdmin.value) return
  const version = ++connectionVersion
  connectionBusy.value = 'load'
  connectionError.value = ''
  connectionFeedback.value = ''
  const keepSelection = connection.value && connectionMode.value !== connection.value.mode
  try {
    const status = await request<ConnectionStatus>('/api/settings/connection')
    if (version !== connectionVersion) return
    updateConnection(status)
    if (!keepSelection && status.mode !== 'demo') connectionMode.value = status.mode
  } catch (caught) {
    if (version === connectionVersion && !expireSession(caught))
      connectionError.value = 'Не удалось проверить подключение. Попробуйте ещё раз.'
  } finally {
    if (version === connectionVersion) connectionBusy.value = null
  }
}

function stopClaudeTerminal() {
  terminalController?.abort()
  terminalController = null
  terminalRunning.value = false
  terminalInputBusy.value = false
  terminalId.value = ''
  terminalOutput.value = ''
  confirmAccountSwitch.value = false
  if (terminalInput.value) terminalInput.value.value = ''
}

function closeClaudeTerminal() {
  stopClaudeTerminal()
  void refreshConnection()
}

async function readTerminal(response: Response, controller: AbortController) {
  if (!response.body) throw new Error('Empty terminal stream')
  const decoder = new TextDecoder()
  const reader = response.body.getReader()
  let buffer = ''
  let ok: boolean | undefined

  function display(line: string) {
    if (!line || terminalController !== controller) return
    const event = JSON.parse(line) as TerminalEvent
    if (event.type === 'start') terminalId.value = event.id
    if (event.type === 'exit') ok = event.ok
    if (event.type === 'output') {
      terminalOutput.value = (terminalOutput.value + event.text).slice(-24_000)
      void nextTick(() => {
        if (terminalScreen.value) terminalScreen.value.scrollTop = terminalScreen.value.scrollHeight
      })
    }
  }

  try {
    while (ok === undefined) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) display(line)
      if (done) {
        display(buffer)
        break
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  return ok === true
}

async function startClaudeTerminal(action: 'login' | 'switch') {
  if (terminalRunning.value || connectionBusy.value || connectionMode.value !== 'subscription') return
  stopClaudeTerminal()
  connectionError.value = ''
  connectionFeedback.value = ''
  const controller = new AbortController()
  terminalRunning.value = true
  terminalController = controller
  terminalOutput.value = 'Запускаем Claude Code…\n'
  let completed = false
  let failure = ''
  try {
    const response = await fetch('/api/settings/claude-terminal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      body: JSON.stringify({ action }),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) throw await failedRequest(response)
    completed = await readTerminal(response, controller)
  } catch (caught) {
    if (terminalController !== controller || expireSession(caught)) return
    failure = caught instanceof RequestError && caught.status === 409
      ? 'Терминал Claude Code уже открыт. Закройте его и попробуйте снова.'
      : 'Не удалось открыть терминал Claude Code.'
  }
  if (terminalController !== controller) return
  const readyBeforeRefresh = connection.value?.subscriptionReady
  stopClaudeTerminal()
  await refreshConnection()
  if (!connectionDialog.value?.open) return
  if (completed && connection.value?.subscriptionReady) {
    connectionFeedback.value = 'Вход в Claude Code подтверждён.'
  } else if (!connectionError.value) {
    connectionError.value = failure || (readyBeforeRefresh && connection.value?.subscriptionReady
      ? 'Вход в новый аккаунт не подтверждён.'
      : 'Claude Code не подтвердил вход. Откройте терминал заново.')
  }
}

async function sendTerminalInput() {
  const controller = terminalController
  const field = terminalInput.value
  if (!controller || !terminalId.value || !field || !field.value || terminalInputBusy.value) return
  const data = field.value + '\r'
  field.value = ''
  terminalInputBusy.value = true
  connectionError.value = ''
  try {
    const response = await fetch('/api/settings/claude-terminal/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: terminalId.value, data }),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) throw await failedRequest(response)
  } catch (caught) {
    if (terminalController === controller && !expireSession(caught))
      connectionError.value = 'Ввод не дошёл до терминала. Попробуйте снова.'
  } finally {
    if (terminalController === controller) terminalInputBusy.value = false
  }
}

async function saveConnection() {
  if (!canSaveConnection.value) return
  const version = ++connectionVersion
  const mode = connectionMode.value
  const key = mode === 'claude' ? apiKey.value.trim() : ''
  apiKey.value = ''
  connectionBusy.value = 'save'
  connectionError.value = ''
  connectionFeedback.value = ''
  try {
    const status = await request<ConnectionStatus>('/api/settings/connection', 'PUT', {
      mode,
      ...(key ? { apiKey: key } : {}),
      ...(providerChanged.value ? { provider: providerDraft.value } : {}),
    })
    if (version !== connectionVersion) return
    updateConnection(status)
    connectionFeedback.value = 'Настройки сохранены.'
  } catch (caught) {
    if (version !== connectionVersion || expireSession(caught)) return
    connectionError.value = caught instanceof RequestError && caught.status === 400
      ? errorText(caught, 'Проверьте формат ключа и адрес API и попробуйте ещё раз.')
      : 'Не удалось сохранить настройки. Попробуйте ещё раз.'
  } finally {
    if (version === connectionVersion) connectionBusy.value = null
  }
}

async function signIn() {
  if (!password.value || loginBusy.value) return
  loginBusy.value = true
  loginError.value = ''
  try {
    await request('/api/auth/login', 'POST', { username: loginName.value.trim(), password: password.value })
    password.value = ''
    try { localStorage.setItem('workspace-login', loginName.value.trim()) } catch { /* приватный режим */ }
    // Сессия с данными учётки: от них зависят доступные режимы, модели и вкладки.
    session.value = await request<Session>('/api/auth/session')
    void loadInstance()
    await Promise.all([loadAgents(), loadPrefs()])
    await loadWorkspace()
  } catch (caught) {
    loginError.value = errorText(caught, 'Не удалось войти. Попробуйте ещё раз.')
  } finally {
    loginBusy.value = false
  }
}

async function signOut() {
  try {
    await request('/api/auth/logout', 'POST')
    clearWorkspace()
    session.value = { authenticated: false, ready: true }
  } catch (caught) {
    if (!expireSession(caught)) error.value = 'Не удалось выйти. Попробуйте ещё раз.'
  }
}

function replaceChatList(response: ChatListResponse, requestedTitleVersion: number) {
  chats.value = response.chats.map((chat) => {
    const renamed = renamedChatTitles.get(chat.id)
    return renamed && renamed.version > requestedTitleVersion ? { ...chat, title: renamed.title } : chat
  })
  if (response.groups) groups.value = response.groups
  serverLock.value = response.serverLock ?? null
  if (response.runs) trackRuns(response.runs)
}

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
  const version = workspaceVersion
  const titleVersion = chatTitleVersion
  try {
    const list = await request<ChatListResponse>('/api/chats')
    if (version === workspaceVersion) replaceChatList(list, titleVersion)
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
    if (version !== workspaceVersion || pending?.chatId !== chatId) return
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
  const version = workspaceVersion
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
    if (version !== workspaceVersion || expireSession(caught)) return
    if (!(stopRequested && controller.signal.aborted) && !controller.signal.aborted)
      failure = 'Связь с идущим ответом прервалась. Ответ продолжается на сервере — откройте чат ещё раз.'
    else if (stopRequested) failure = stoppedText
  } finally {
    if (streamController === controller) {
      streamController = null
      stopBusy.value = false
    }
    if (run) run.approvals = []
    if (version === workspaceVersion && outgoing.value?.chatId === chatId) outgoing.value = null
  }
  if (version !== workspaceVersion) return
  void refreshLimits()
  await pollRuns()
  if (activeId.value === chatId) {
    await selectChat(chatId)
    if (failure && activeId.value === chatId) error.value = failure
  }
}

// ---------- Левое меню ----------

const narrowScreen = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 730px)').matches

function toggleSidebar() {
  if (narrowScreen()) sidebarOpen.value = !sidebarOpen.value
  else sidebarCollapsed.value = !sidebarCollapsed.value
}

function toggleGroup(id: string) {
  collapsedGroups.value = collapsedGroups.value.includes(id)
    ? collapsedGroups.value.filter(item => item !== id)
    : [...collapsedGroups.value, id]
}

function toggleChatMenu(kind: ChatMenu['kind'], id: string) {
  const current = chatMenu.value
  chatMenu.value = current && current.kind === kind && current.id === id ? null : { kind, id }
}

// Меню у нижних строк не должно обрезаться краем списка: ставим его поверх, при нехватке места — вверх.
watch(chatMenu, async () => {
  await nextTick()
  const menu = document.querySelector<HTMLElement>('.sidebar .item-menu')
  const trigger = menu?.parentElement?.querySelector<HTMLElement>('.item-menu-trigger')
  if (!menu || !trigger) return
  Object.assign(menu.style, { position: 'fixed', top: '0px', left: '0px', right: 'auto' })
  // Точка отсчёта fixed на телефоне — выдвижная панель, а не окно: учитываем сдвиг.
  const origin = menu.getBoundingClientRect()
  const anchor = trigger.getBoundingClientRect()
  const below = anchor.bottom + 4
  const top = below + origin.height > window.innerHeight - 8 ? Math.max(8, anchor.top - origin.height - 4) : below
  menu.style.top = top - origin.top + 'px'
  menu.style.left = Math.max(8, anchor.right - origin.width) - origin.left + 'px'
})

async function togglePin(chatId: string) {
  chatMenu.value = null
  const chat = chats.value.find(item => item.id === chatId)
  if (!chat) return
  const version = workspaceVersion
  const pinned = !chat.pinned
  chats.value = chats.value.map(item => item.id === chatId ? { ...item, pinned } : item)
  try {
    await request('/api/chats/' + encodeURIComponent(chatId), 'PATCH', { pinned })
  } catch (caught) {
    if (version !== workspaceVersion || expireSession(caught)) return
    chats.value = chats.value.map(item => item.id === chatId ? { ...item, pinned: !pinned } : item)
    error.value = errorText(caught, 'Не удалось закрепить чат.')
  }
}

// ---------- Режим, модель и глубина — свои у каждого чата ----------

function restoreChatSettings(chatId: string) {
  const chat = chats.value.find(item => item.id === chatId)
  const agent = agentById(chat?.agentId)
  const saved = chat?.settings
  if (!saved) {
    if (agent && !projectModes.has(chatId)) applyAgentSettings(chatId, agent)
    return
  }
  selectedModel.value = saved.model
  selectedEffort.value = saved.effort
  if (projectModes.has(chatId) || saved.mode === 'chat') return
  // Доступ к серверу после перезагрузки страницы сам не включается — кроме чата агента с этим режимом.
  if (!isServerProjectMode(saved.mode) || agent?.mode === saved.mode) projectModes.set(chatId, saved.mode as ProjectMode)
}

async function rememberChatSettings() {
  const chatId = activeId.value
  const chat = chats.value.find(item => item.id === chatId)
  if (!chat) return
  const settings: ChatSettings = { mode: projectMode.value || 'chat', model: selectedModel.value, effort: selectedEffort.value }
  chat.settings = settings
  try {
    await request('/api/chats/' + encodeURIComponent(chatId), 'PATCH', { settings })
  } catch (caught) {
    expireSession(caught)
  }
}

// ---------- Поиск по чатам ----------

const searchQuery = ref('')
const searchResults = ref<Array<{ chatId: string; snippet: string }>>([])
const searchBusy = ref(false)
const searching = computed(() => searchQuery.value.trim().length >= 2)
const foundChats = computed(() => searchResults.value.flatMap((result) => {
  const chat = chats.value.find(item => item.id === result.chatId)
  return chat ? [{ chat, snippet: result.snippet }] : []
}))
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchVersion = 0

watch(searchQuery, (value) => {
  clearTimeout(searchTimer)
  const version = ++searchVersion
  searchResults.value = []
  searchBusy.value = value.trim().length >= 2
  if (!searchBusy.value) return
  searchTimer = setTimeout(async () => {
    try {
      const { results } = await request<{ results: Array<{ chatId: string; snippet: string }> }>('/api/chats/search?q=' + encodeURIComponent(value.trim()))
      if (version === searchVersion) searchResults.value = results
    } catch (caught) {
      if (version === searchVersion && !expireSession(caught)) error.value = errorText(caught, 'Поиск не удался.')
    } finally {
      if (version === searchVersion) searchBusy.value = false
    }
  }, 250)
})

// ---------- Копирование блока кода ----------

async function onThreadClick(event: MouseEvent) {
  const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.md-copy') : null
  const code = button?.closest('.md-code')?.querySelector('code')?.textContent
  if (!button || code == null) return
  try {
    await navigator.clipboard.writeText(code)
    button.textContent = 'Скопировано'
    setTimeout(() => { button.textContent = 'Копировать' }, 1800)
  } catch {
    error.value = 'Браузер не дал доступ к буферу обмена.'
  }
}

function closeChatMenu(event?: Event) {
  if (!chatMenu.value) return
  // composedPath, а не target.closest: Vue может успеть убрать нажатую кнопку из DOM.
  const path = event?.composedPath() ?? []
  if (path.some(node => node instanceof Element && node.matches('.item-menu, .item-menu-trigger'))) return
  chatMenu.value = null
}

function chatIsBusy(id: string) {
  return outgoing.value?.chatId === id || Boolean(runOf(id))
}

// ---------- Чаты: перенос и удаление ----------

async function moveChatTo(chatId: string, groupId: string | null) {
  chatMenu.value = null
  const chat = chats.value.find(item => item.id === chatId)
  if (!chat || (chat.groupId ?? null) === groupId) return
  const version = workspaceVersion
  const previous = chat.groupId ?? null
  // Переносим сразу, при ошибке возвращаем на место.
  chats.value = chats.value.map(item => item.id === chatId ? { ...item, groupId } : item)
  try {
    await request<{ chat: Chat }>('/api/chats/' + encodeURIComponent(chatId), 'PATCH', { groupId })
  } catch (caught) {
    if (version !== workspaceVersion || expireSession(caught)) return
    chats.value = chats.value.map(item => item.id === chatId ? { ...item, groupId: previous } : item)
    error.value = 'Не удалось перенести чат. Попробуйте ещё раз.'
  }
}

function askDeleteChat(chatId: string) {
  chatMenu.value = null
  const chat = chats.value.find(item => item.id === chatId)
  if (!chat) return
  if (chatIsBusy(chatId)) {
    error.value = 'В этом чате идёт ответ. Остановите его и повторите удаление.'
    return
  }
  openConfirm({
    title: 'Удалить чат?',
    text: `Чат «${chat.title}» и вся его переписка будут удалены без возможности восстановления.`,
    confirmLabel: 'Удалить',
    run: async () => {
      await request('/api/chats/' + encodeURIComponent(chatId), 'DELETE')
      const index = chats.value.findIndex(item => item.id === chatId)
      chats.value = chats.value.filter(item => item.id !== chatId)
      draftsByChat.delete(chatId)
      projectModes.delete(chatId)
      renamedChatTitles.delete(chatId)
      if (projectRun.value?.chatId === chatId) projectRun.value = null
      if (activeId.value === chatId) {
        activeId.value = ''
        messages.value = []
        draft.value = ''
        const next = chats.value[Math.min(Math.max(index, 0), chats.value.length - 1)]
        if (next) await selectChat(next.id)
      }
    },
  })
}

// ---------- Группы ----------

async function openNameDialog(state: NameDialog, initial = '') {
  chatMenu.value = null
  const dialog = nameDialog.value
  if (!dialog || dialog.open) return
  nameState.value = state
  nameDraft.value = initial
  nameError.value = ''
  nameBusy.value = false
  dialog.showModal()
  await nextTick()
  if (dialog.open) nameInput.value?.select()
}

function cancelNameDialog(event: Event) {
  if (nameBusy.value) event.preventDefault()
}

async function saveName() {
  const state = nameState.value
  if (!state || nameBusy.value) return
  const name = nameDraft.value.trim()
  if (!name || [...name].length > 60 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) {
    nameError.value = 'Введите название в одну строку длиной до 60 символов.'
    nameInput.value?.focus()
    return
  }
  const version = workspaceVersion
  nameBusy.value = true
  nameError.value = ''
  try {
    if (state.kind === 'group-create') {
      const { group } = await request<{ group: ChatGroup }>('/api/groups', 'POST', { name })
      if (version !== workspaceVersion) return
      groups.value = [...groups.value, group].sort((a, b) => a.name.localeCompare(b.name, 'ru'))
      // Если меню вызвали у чата — сразу переносим его в новую группу.
      if (state.id) await moveChatTo(state.id, group.id)
    } else {
      const { group } = await request<{ group: ChatGroup }>('/api/groups/' + encodeURIComponent(state.id), 'PATCH', { name })
      if (version !== workspaceVersion) return
      groups.value = groups.value.map(item => item.id === group.id ? group : item)
        .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    }
    nameDialog.value?.close()
  } catch (caught) {
    if (version !== workspaceVersion || expireSession(caught)) return
    nameError.value = caught instanceof RequestError && caught.status === 400
      ? 'Проверьте название или количество групп (не больше 100).'
      : 'Не удалось сохранить группу. Попробуйте ещё раз.'
  } finally {
    if (version === workspaceVersion) nameBusy.value = false
  }
}

function clearNameDialog() {
  nameState.value = null
  nameDraft.value = ''
  nameError.value = ''
  nameBusy.value = false
}

function askDeleteGroup(groupId: string) {
  chatMenu.value = null
  const group = groups.value.find(item => item.id === groupId)
  if (!group) return
  const count = chats.value.filter(chat => chat.groupId === groupId).length
  openConfirm({
    title: 'Удалить группу?',
    text: count
      ? `Группа «${group.name}» будет удалена. Её чаты (${count}) не удаляются, а переходят в «Без группы».`
      : `Группа «${group.name}» будет удалена.`,
    confirmLabel: 'Удалить группу',
    run: async () => {
      await request('/api/groups/' + encodeURIComponent(groupId), 'DELETE')
      groups.value = groups.value.filter(item => item.id !== groupId)
      chats.value = chats.value.map(chat => chat.groupId === groupId ? { ...chat, groupId: null } : chat)
      collapsedGroups.value = collapsedGroups.value.filter(item => item !== groupId)
    },
  })
}

// ---------- Перетаскивание чата в группу ----------

function onChatDragStart(event: DragEvent, chatId: string) {
  dragChatId.value = chatId
  event.dataTransfer?.setData('text/plain', chatId)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function onSectionDragOver(event: DragEvent, sectionId: string) {
  if (!dragChatId.value || sectionId === pinnedSection) return
  event.preventDefault()
  dropTarget.value = sectionId
}

function onSectionDrop(sectionId: string) {
  const chatId = dragChatId.value
  dragChatId.value = ''
  dropTarget.value = null
  if (chatId && sectionId !== pinnedSection) void moveChatTo(chatId, sectionId || null)
}

function onChatDragEnd() {
  dragChatId.value = ''
  dropTarget.value = null
}

// ---------- Подтверждение опасных действий ----------

function openConfirm(state: ConfirmState) {
  const dialog = confirmDialog.value
  if (!dialog || dialog.open) return
  confirmState.value = state
  confirmError.value = ''
  confirmBusy.value = false
  dialog.showModal()
}

function cancelConfirm(event: Event) {
  if (confirmBusy.value) event.preventDefault()
}

async function runConfirm() {
  const state = confirmState.value
  if (!state || confirmBusy.value) return
  const version = workspaceVersion
  confirmBusy.value = true
  confirmError.value = ''
  try {
    await state.run()
    if (version === workspaceVersion) confirmDialog.value?.close()
  } catch (caught) {
    if (version !== workspaceVersion || expireSession(caught)) return
    confirmError.value = caught instanceof RequestError && caught.status === 409 && !caught.detail
      ? 'В этом чате идёт ответ. Остановите его и повторите.'
      : errorText(caught, 'Не удалось выполнить действие. Попробуйте ещё раз.')
  } finally {
    if (version === workspaceVersion) confirmBusy.value = false
  }
}

// ---------- Лимиты и расход ----------

let limitsLoading = false
async function refreshLimits(fresh = false) {
  if (limitsLoading || !session.value?.authenticated || !canSeeUsage.value) return
  limitsLoading = true
  const version = workspaceVersion
  try {
    const limits = await request<PlanLimits>('/api/usage/limits' + (fresh ? '?fresh=1' : ''))
    if (version === workspaceVersion) planLimitsState.value = limits
  } catch (caught) {
    expireSession(caught)
  } finally {
    limitsLoading = false
  }
}

async function refreshUsage() {
  if (usageBusy.value || !canSeeUsage.value) return
  usageBusy.value = true
  usageError.value = ''
  const version = workspaceVersion
  try {
    const report = await request<UsageReport>('/api/usage')
    if (version !== workspaceVersion) return
    usageReport.value = report
    planLimitsState.value = report.limits
  } catch (caught) {
    if (!expireSession(caught)) usageError.value = 'Не удалось получить данные об использовании.'
  } finally {
    usageBusy.value = false
  }
}

async function refreshUsageFresh() {
  await refreshLimits(true)
  await refreshUsage()
}

// Индикатор в шапке: окно 5 часов и недельное по всем моделям.
const headerWindows = computed(() => {
  const limits = planLimitsState.value
  if (!limits?.available) return []
  const pick = (test: (key: string) => boolean) => limits.windows.find(item => test(item.key))
  return [
    pick(key => key === 'session' || key === 'five_hour'),
    pick(key => key === 'weekly_all' || key === 'seven_day'),
  ].filter((item): item is PlanWindow => Boolean(item))
})

const limitsLevel = computed(() => {
  if (planLimitsState.value?.blockedUntil) return 'critical'
  const levels = planLimitsState.value?.windows.map(item => item.severity) ?? []
  return levels.includes('critical') ? 'critical' : levels.includes('warning') ? 'warning' : 'normal'
})

const limitsTooltip = computed(() => {
  const limits = planLimitsState.value
  if (!limits) return ''
  const lines = limits.windows.map(item => `${item.label}: ${formatPercent(item.percent)}` + (item.resetsAt ? `, сброс ${formatReset(item.resetsAt)}` : ''))
  if (limits.blockedUntil) lines.unshift('Лимит исчерпан, доступно ' + formatReset(limits.blockedUntil))
  if (limits.error) lines.push(limits.error)
  lines.push('Нажмите, чтобы открыть подробности')
  return lines.join('\n')
})

function windowShortLabel(item: PlanWindow) {
  return item.key === 'session' || item.key === 'five_hour' ? '5 ч' : 'нед'
}

function severityClass(severity: string) {
  return severity === 'critical' ? 'meter-danger' : severity === 'warning' ? 'meter-warn' : ''
}

function formatPercent(value: number) {
  return (value < 10 && value % 1 ? value.toFixed(1) : String(Math.round(value))).replace('.', ',') + '%'
}

function formatReset(iso: string) {
  const at = new Date(iso)
  const left = at.getTime() - Date.now()
  if (Number.isNaN(left)) return ''
  if (left <= 0) return 'уже сейчас'
  const minutes = Math.round(left / 60_000)
  const time = at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (minutes < 60) return `через ${minutes} мин (${time})`
  if (minutes < 24 * 60) return `через ${Math.floor(minutes / 60)} ч ${minutes % 60} мин (${time})`
  return at.toLocaleString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function formatTokens(value: number) {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1).replace('.', ',') + ' млн'
  if (value >= 1_000) return (value / 1_000).toFixed(value >= 10_000 ? 0 : 1).replace('.', ',') + ' тыс.'
  return String(value)
}

function formatUsd(value: number) {
  return '$' + (value >= 100 ? value.toFixed(0) : value >= 1 ? value.toFixed(2) : value.toFixed(3)).replace('.', ',')
}

function totalTokens(item: UsageTotals) {
  return item.inputTokens + item.outputTokens + item.cacheReadTokens + item.cacheWriteTokens
}

const usagePeriods = computed(() => usageReport.value ? [
  { label: 'Сегодня', value: usageReport.value.periods.today },
  { label: '7 дней', value: usageReport.value.periods.week },
  { label: '30 дней', value: usageReport.value.periods.month },
  { label: 'Всего', value: usageReport.value.periods.all },
] : [])

const usageDayMax = computed(() => Math.max(1, ...(usageReport.value?.days.map(day => day.tokens) ?? [])))

const lastTurnLabel = computed(() => {
  const usage = lastTurnUsage.value
  if (!usage) return ''
  return `${formatTokens(usage.inputTokens)} вход · ${formatTokens(usage.outputTokens)} выход`
    + (usage.durationMs ? ` · ${Math.round(usage.durationMs / 1000)} с` : '')
})

watch(() => session.value?.authenticated, (authenticated) => {
  if (limitsTimer) clearInterval(limitsTimer)
  limitsTimer = undefined
  if (!authenticated) return
  void refreshLimits()
  // Раз в 5 минут, пока вкладка открыта; запрос лимитов не тратит токены.
  limitsTimer = setInterval(() => { if (document.visibilityState === 'visible') void refreshLimits() }, 300_000)
}, { immediate: true })

onBeforeUnmount(() => { if (limitsTimer) clearInterval(limitsTimer) })

// ---------- Ресурсы сервера (в настройках) ----------

async function refreshSystem() {
  if (systemBusy.value || !canSeeServer.value) return
  systemBusy.value = true
  systemError.value = ''
  try {
    systemInfo.value = await request<SystemInfo>('/api/settings/system')
  } catch (caught) {
    if (!expireSession(caught)) systemError.value = 'Не удалось получить данные о сервере.'
  } finally {
    systemBusy.value = false
  }
}

function formatBytes(value: number) {
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ']
  let size = value
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++ }
  return (size >= 100 || unit === 0 ? Math.round(size) : size.toFixed(1)).toString().replace('.', ',') + ' ' + units[unit]
}

function formatDuration(seconds: number) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds % 86400 / 3600)
  const minutes = Math.floor(seconds % 3600 / 60)
  if (days) return `${days} д ${hours} ч`
  if (hours) return `${hours} ч ${minutes} мин`
  return `${minutes} мин`
}

function percent(part: number, total: number) {
  return total > 0 ? Math.min(100, Math.round(part / total * 100)) : 0
}

function meterLevel(value: number) {
  return value >= 90 ? 'meter-danger' : value >= 75 ? 'meter-warn' : ''
}

function clearRenameForm() {
  renameId.value = ''
  renameDraft.value = ''
  renameError.value = ''
  renameBusy.value = false
}

async function openRenameChat(chatId?: unknown) {
  chatMenu.value = null
  const chat = typeof chatId === 'string' ? chats.value.find(item => item.id === chatId) : activeChat.value
  const dialog = renameDialog.value
  if (!chat || !dialog || dialog.open || renameBusy.value) return
  renameId.value = chat.id
  renameDraft.value = chat.title
  renameError.value = ''
  dialog.showModal()
  await nextTick()
  if (dialog.open) renameInput.value?.select()
}

function cancelRenameChat(event: Event) {
  if (renameBusy.value) event.preventDefault()
}

async function saveChatTitle() {
  const id = renameId.value
  if (!id || renameBusy.value) return
  const newTitle = renameDraft.value.trim()
  if (!newTitle || [...newTitle].length > chatTitleLimit || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(newTitle)) {
    renameError.value = 'Введите название в одну строку длиной до 120 символов.'
    renameInput.value?.focus()
    return
  }
  const version = workspaceVersion
  renameBusy.value = true
  renameError.value = ''
  try {
    const { chat } = await request<{ chat: Chat }>('/api/chats/' + encodeURIComponent(id), 'PATCH', { title: newTitle })
    if (version !== workspaceVersion) return
    renamedChatTitles.set(id, { title: chat.title, version: ++chatTitleVersion })
    chats.value = chats.value.map(current => current.id === id ? { ...current, title: chat.title } : current)
    renameDialog.value?.close()
  } catch (caught) {
    if (version !== workspaceVersion || expireSession(caught)) return
    renameError.value = caught instanceof RequestError && caught.status === 400
      ? 'Введите название в одну строку длиной до 120 символов.'
      : 'Не удалось сохранить название. Попробуйте ещё раз.'
  } finally {
    if (version === workspaceVersion) renameBusy.value = false
  }
}

async function selectChat(id: string, focus = false) {
  if (activeId.value !== id) {
    if (!renameBusy.value) renameDialog.value?.close()
    if (activeId.value && draft.value) draftsByChat.set(activeId.value, draft.value)
    else if (activeId.value) draftsByChat.delete(activeId.value)
    activeId.value = id
    messages.value = []
    draft.value = draftsByChat.get(id) ?? ''
    restoreChatSettings(id)
  }
  sidebarOpen.value = false
  error.value = ''
  const version = ++detailVersion
  detailLoading.value = true
  try {
    const detail = await request<{ chat: Chat; messages: Message[] }>('/api/chats/' + encodeURIComponent(id))
    if (version !== detailVersion) return
    messages.value = detail.messages
    await scrollToLatest(true)
  } catch (caught) {
    if (version === detailVersion && !expireSession(caught))
      error.value = errorText(caught, 'Не удалось открыть чат. Выберите его ещё раз.')
  } finally {
    if (version === detailVersion) detailLoading.value = false
  }
  // В чате идёт ответ (в фоне или начатый в другой вкладке) — показываем его продолжение.
  if (version === detailVersion && activeId.value === id && runOf(id) && !outgoing.value) void attachToRun(id)
  if (focus && activeId.value === id) {
    await nextTick()
    composer.value?.focus()
  }
}

async function createChat(groupId?: unknown) {
  if (createBusy.value) return
  chatMenu.value = null
  const version = workspaceVersion
  createBusy.value = true
  error.value = ''
  const group = typeof groupId === 'string' && groupId ? groupId : ''
  if (group) collapsedGroups.value = collapsedGroups.value.filter(item => item !== group)
  try {
    const { chat } = await request<{ chat: Chat }>('/api/chats' + (group ? '?group=' + encodeURIComponent(group) : ''), 'POST')
    if (version !== workspaceVersion) return
    chats.value = [chat, ...chats.value]
    await selectChat(chat.id, true)
  } catch (caught) {
    if (version === workspaceVersion && !expireSession(caught))
      error.value = errorText(caught, 'Не удалось создать чат. Попробуйте ещё раз.')
  } finally {
    if (version === workspaceVersion) createBusy.value = false
  }
}

// ---------- Агенты: сохранённые пресеты, у каждого основной чат и по желанию дополнительные ----------
const agents = ref<Agent[]>([])
const agentsOpen = ref(true)
const agentDialog = ref<HTMLDialogElement | null>(null)
const agentForm = ref<AgentForm>(emptyAgentForm())
const agentEditId = ref('')
const agentBusy = ref(false)
const agentError = ref('')
const agentIcons = ['🤖', '🛠️', '🧩', '🔎', '📊', '✍️', '📚', '🧪', '🌐', '🗂️', '💡', '🎓', '🧮', '🔐', '🐞', '🗣️']
const agentModeLabel = (mode: AccessMode) => modeLabels[mode] ?? mode
const agentById = (id: string | null | undefined) => (id ? agents.value.find(agent => agent.id === id) : undefined)

// Список чатов под агентом: основной первым, затем по свежести.
const expandedAgents = ref<string[]>([])
const chatsOfAgent = (agent: Agent) => chats.value.filter(chat => chat.agentId === agent.id)
  .sort((a, b) => Number(b.id === agent.mainChatId) - Number(a.id === agent.mainChatId))
const isMainChat = (chat: Chat) => agentById(chat.agentId)?.mainChatId === chat.id

function toggleAgentChats(id: string) {
  expandedAgents.value = expandedAgents.value.includes(id)
    ? expandedAgents.value.filter(item => item !== id)
    : [...expandedAgents.value, id]
}

async function makeMainChat(agentId: string, chatId: string) {
  chatMenu.value = null
  const version = workspaceVersion
  try {
    const { agent } = await request<{ agent: Agent }>('/api/agents/' + encodeURIComponent(agentId) + '/main', 'PUT', { chatId })
    if (version === workspaceVersion) agents.value = agents.value.map(item => item.id === agent.id ? agent : item)
  } catch (caught) {
    if (version === workspaceVersion && !expireSession(caught)) error.value = errorText(caught, 'Не удалось сменить основной чат.')
  }
}

function emptyAgentForm(): AgentForm {
  return { name: '', icon: '🤖', description: '', instructions: '', mode: 'chat', model: 'sonnet', effort: 'low' }
}

async function loadAgents() {
  try {
    agents.value = (await request<{ agents: Agent[] }>('/api/agents')).agents
  } catch (caught) {
    expireSession(caught)
  }
}

function openAgentEditor(agent?: Agent, copy = false) {
  chatMenu.value = null
  agentError.value = ''
  agentEditId.value = agent && !copy ? agent.id : ''
  agentForm.value = agent
    ? { name: copy ? agent.name + ' (копия)' : agent.name, icon: agent.icon, description: agent.description,
        instructions: agent.instructions, mode: agent.mode, model: agent.model, effort: agent.effort }
    : emptyAgentForm()
  // Значения, недоступные учётке, заменяем разрешёнными — иначе сервер откажет при сохранении.
  if (!visibleModes.value.some(option => (option.value || 'chat') === agentForm.value.mode)) agentForm.value.mode = 'chat'
  if (!visibleModels.value.some(option => option.value === agentForm.value.model)) agentForm.value.model = visibleModels.value[0]?.value ?? ''
  if (!visibleEfforts.value.some(option => option.value === agentForm.value.effort)) agentForm.value.effort = visibleEfforts.value.at(-1)?.value ?? 'low'
  agentDialog.value?.showModal()
}

async function saveAgent() {
  if (agentBusy.value) return
  agentBusy.value = true
  agentError.value = ''
  try {
    const { agent } = agentEditId.value
      ? await request<{ agent: Agent }>('/api/agents/' + encodeURIComponent(agentEditId.value), 'PATCH', agentForm.value)
      : await request<{ agent: Agent }>('/api/agents', 'POST', agentForm.value)
    agents.value = [...agents.value.filter(item => item.id !== agent.id), agent]
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    agentDialog.value?.close()
  } catch (caught) {
    if (!expireSession(caught)) agentError.value = errorText(caught, 'Не удалось сохранить агента.')
  } finally {
    agentBusy.value = false
  }
}

function askDeleteAgent(agent: Agent) {
  chatMenu.value = null
  openConfirm({
    title: 'Удалить агента?',
    text: `Агент «${agent.name}» будет удалён. Его чаты останутся, но уже без его инструкции.`,
    confirmLabel: 'Удалить',
    run: async () => {
      await request('/api/agents/' + encodeURIComponent(agent.id), 'DELETE')
      agents.value = agents.value.filter(item => item.id !== agent.id)
    },
  })
}

/** Режим, модель и глубина агента — для выбранного чата. Недоступное учётке отсеет общий watch выше. */
function applyAgentSettings(chatId: string, agent: Agent) {
  if (agent.mode === 'chat') projectModes.delete(chatId)
  else projectModes.set(chatId, agent.mode as ProjectMode)
  selectedModel.value = agent.model
  selectedEffort.value = agent.effort
}

/** Клик по агенту: открыть его основной чат. */
async function openAgent(agent: Agent) {
  if (createBusy.value) return
  chatMenu.value = null
  const version = workspaceVersion
  createBusy.value = true
  error.value = ''
  try {
    const { chat } = await request<{ chat: Chat }>('/api/agents/' + encodeURIComponent(agent.id) + '/open', 'POST')
    if (version !== workspaceVersion) return
    if (!chats.value.some(item => item.id === chat.id)) chats.value = [chat, ...chats.value]
    agent.mainChatId = chat.id
    // Чат уже на экране — не перезагружаем его и не сбрасываем выбранные настройки.
    if (activeId.value === chat.id) {
      sidebarOpen.value = false
      await nextTick()
      composer.value?.focus()
      return
    }
    await selectChat(chat.id, true)
  } catch (caught) {
    if (version === workspaceVersion && !expireSession(caught))
      error.value = errorText(caught, 'Не удалось открыть чат агента.')
  } finally {
    if (version === workspaceVersion) createBusy.value = false
  }
}

/** Пункт меню «⋯»: дополнительный чат с агентом под отдельную задачу. */
async function startAgent(agent: Agent) {
  if (createBusy.value) return
  chatMenu.value = null
  const version = workspaceVersion
  createBusy.value = true
  error.value = ''
  try {
    const { chat } = await request<{ chat: Chat }>('/api/chats?agent=' + encodeURIComponent(agent.id), 'POST')
    if (version !== workspaceVersion) return
    chats.value = [chat, ...chats.value]
    if (!expandedAgents.value.includes(agent.id)) expandedAgents.value = [...expandedAgents.value, agent.id]
    await selectChat(chat.id, true)
  } catch (caught) {
    if (version === workspaceVersion && !expireSession(caught))
      error.value = errorText(caught, 'Не удалось запустить агента.')
  } finally {
    if (version === workspaceVersion) createBusy.value = false
  }
}

async function usePrompt(prompt: string) {
  if (!activeId.value) await createChat()
  if (!activeId.value) return
  draft.value = prompt
  await nextTick()
  composer.value?.focus()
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
  const version = workspaceVersion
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
    if (version === workspaceVersion) run.approvals = run.approvals.filter(item => item.id !== approval.id)
  } catch (caught) {
    if (version !== workspaceVersion || expireSession(caught) || !run.approvals.includes(approval)) return
    approval.error = caught instanceof RequestError && [404, 409, 410].includes(caught.status)
      ? 'Запрос уже закрыт или истёк.'
      : 'Не удалось отправить решение. Попробуйте ещё раз.'
  } finally {
    approval.busy = false
  }
}

// ---------- Вложения ----------

function pendingList(chatId: string) {
  let list = pendingByChat.get(chatId)
  if (!list) {
    list = []
    pendingByChat.set(chatId, list)
  }
  return pendingByChat.get(chatId)!
}

function releasePreview(file: PendingFile) {
  if (file.preview) URL.revokeObjectURL(file.preview)
  file.preview = ''
}

/** Большие картинки уменьшаем в браузере: модели хватает 2400 px, а загрузка быстрее. */
async function prepareImage(file: File): Promise<Blob> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') return file
  try {
    const bitmap = await createImageBitmap(file)
    const longest = Math.max(bitmap.width, bitmap.height)
    if (longest <= 2400 && file.size <= 3_500_000) {
      bitmap.close()
      return file
    }
    const scale = Math.min(1, 2400 / longest)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const encode = (type: string, quality?: number) => new Promise<Blob | null>(done => canvas.toBlob(done, type, quality))
    let blob = file.type === 'image/png' ? await encode('image/png') : null
    if (!blob || blob.size > 3_500_000) blob = await encode('image/jpeg', 0.88)
    return blob && blob.size < file.size ? blob : file
  } catch {
    return file
  }
}

function blobName(name: string, blob: Blob) {
  if (blob.type === 'image/jpeg' && !/\.jpe?g$/i.test(name)) return name.replace(/\.[^.]+$/, '') + '.jpg'
  return name
}

async function uploadPending(chatId: string, entry: PendingFile, file: File) {
  try {
    const body = await prepareImage(file)
    if (body.size > uploadLimit) throw new RequestError(413)
    const name = blobName(file.name, body)
    entry.name = name
    entry.size = body.size
    const response = await fetch('/api/chats/' + encodeURIComponent(chatId) + '/attachments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) },
      body,
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (!response.ok) throw await failedRequest(response)
    const { attachment } = await response.json() as { attachment: Attachment }
    // Файл могли убрать, пока он загружался.
    if (!pendingByChat.get(chatId)?.includes(entry)) {
      void fetch('/api/attachments/' + encodeURIComponent(attachment.id), { method: 'DELETE', credentials: 'same-origin' })
      return
    }
    entry.attachment = attachment
    entry.status = 'ready'
  } catch (caught) {
    if (expireSession(caught)) return
    entry.status = 'error'
    entry.error = caught instanceof RequestError && caught.status === 413 ? 'больше 2 ГБ'
      : caught instanceof RequestError && caught.status === 429 ? 'слишком много файлов'
        : 'не загрузился'
  }
}

function addFiles(files: Iterable<File>) {
  const chatId = activeId.value
  if (!chatId || outgoing.value) return
  const list = pendingList(chatId)
  for (const file of files) {
    if (list.length >= filesPerMessage) {
      error.value = 'К одному сообщению можно приложить до 10 файлов.'
      break
    }
    list.push({
      key: 'f' + ++pendingKey,
      name: file.name || 'file',
      size: file.size,
      preview: file.type.startsWith('image/') && file.size < 30_000_000 ? URL.createObjectURL(file) : '',
      status: 'uploading',
      error: '',
    })
    // Берём реактивную копию, чтобы интерфейс видел смену статуса.
    const entry = list[list.length - 1]!
    if (file.size > uploadLimit && !file.type.startsWith('image/')) {
      entry.status = 'error'
      entry.error = 'больше 2 ГБ'
      continue
    }
    void uploadPending(chatId, entry, file)
  }
}

// ---------- Облачные диски (rclone), только у главной учётки ----------
type CloudRemote = { name: string; type: string }
type CloudEntry = { name: string; path: string; dir: boolean; size: number; modified: string | null; mime: string | null }
type CloudAbout = { total: number | null; used: number | null; free: number | null } | null
type CloudPurpose = { kind: 'attach' } | { kind: 'save'; attachmentId: string; name: string } | { kind: 'backup' }
const cloudAllowed = computed(() => Boolean(currentUser.value?.primary))
const cloud = ref<{ installed: boolean; version: string | null; remotes: CloudRemote[] } | null>(null)
const cloudDialog = ref<HTMLDialogElement | null>(null)
const cloudPurpose = ref<CloudPurpose>({ kind: 'attach' })
const cloudRemote = ref('')
const cloudPath = ref('')
const cloudEntries = ref<CloudEntry[]>([])
const cloudAboutInfo = ref<CloudAbout>(null)
const cloudBusy = ref(false)
const cloudError = ref('')
const cloudDone = ref('')
const cloudForm = ref({ name: '', kind: 'yandex-webdav', user: '', pass: '', url: '', token: '' })
const cloudFormBusy = ref(false)
const cloudFormError = ref('')
const cloudKinds = [
  { value: 'yandex-webdav', label: 'Яндекс.Диск (пароль приложения)' },
  { value: 'yandex-oauth', label: 'Яндекс.Диск (вход в аккаунт)' },
  { value: 'google-drive', label: 'Google Drive (вход в аккаунт)' },
  { value: 'mailru', label: 'Облако Mail.ru (пароль приложения)' },
  { value: 'webdav', label: 'Другой WebDAV (Nextcloud и т. п.)' },
]
const cloudCrumbs = computed(() => {
  const parts = cloudPath.value ? cloudPath.value.split('/') : []
  return parts.map((name, index) => ({ name, path: parts.slice(0, index + 1).join('/') }))
})

async function loadCloud() {
  if (!cloudAllowed.value) return
  try {
    cloud.value = await request('/api/cloud')
  } catch (caught) {
    if (!expireSession(caught)) cloud.value = { installed: false, version: null, remotes: [] }
  }
}

async function openCloud(purpose: CloudPurpose) {
  cloudPurpose.value = purpose
  cloudError.value = ''
  cloudDone.value = ''
  if (!cloud.value) await loadCloud()
  if (!cloud.value?.remotes.length) {
    openSettings('cloud')
    return
  }
  if (!cloud.value.remotes.some(remote => remote.name === cloudRemote.value)) cloudRemote.value = cloud.value.remotes[0]!.name
  cloudPath.value = purpose.kind === 'backup' && !cloudPath.value ? '' : cloudPath.value
  cloudDialog.value?.showModal()
  await browseCloud(cloudPath.value, true)
}

async function browseCloud(path: string, about = false) {
  cloudBusy.value = true
  cloudError.value = ''
  try {
    const result = await request<{ path: string; entries: CloudEntry[]; about: CloudAbout }>('/api/cloud/list?remote='
      + encodeURIComponent(cloudRemote.value) + '&path=' + encodeURIComponent(path) + (about ? '&about=1' : ''))
    cloudPath.value = result.path
    cloudEntries.value = result.entries
    if (about) cloudAboutInfo.value = result.about
  } catch (caught) {
    if (!expireSession(caught)) cloudError.value = errorText(caught, 'Не удалось открыть папку.')
    if (path) cloudPath.value = path.split('/').slice(0, -1).join('/')
  } finally {
    cloudBusy.value = false
  }
}

async function pickCloudEntry(entry: CloudEntry) {
  if (entry.dir) return browseCloud(entry.path)
  if (cloudPurpose.value.kind !== 'attach') return
  const chatId = activeId.value
  if (!chatId) return
  const list = pendingList(chatId)
  if (list.length >= filesPerMessage) {
    cloudError.value = 'К одному сообщению можно приложить до 10 файлов.'
    return
  }
  if (entry.size > uploadLimit) {
    cloudError.value = 'Файл больше 25 МБ: так его приложить нельзя.'
    return
  }
  list.push({ key: 'f' + ++pendingKey, name: entry.name, size: entry.size, preview: '', status: 'uploading', error: '' })
  const pending = list[list.length - 1]!
  cloudDialog.value?.close()
  try {
    const { attachment } = await request<{ attachment: Attachment }>('/api/cloud/attach', 'POST', { chatId, remote: cloudRemote.value, path: entry.path })
    if (!pendingByChat.get(chatId)?.includes(pending)) {
      void fetch('/api/attachments/' + encodeURIComponent(attachment.id), { method: 'DELETE', credentials: 'same-origin' })
      return
    }
    pending.attachment = attachment
    pending.status = 'ready'
  } catch (caught) {
    if (expireSession(caught)) return
    pending.status = 'error'
    pending.error = caught instanceof RequestError && caught.status === 413 ? 'больше 25 МБ' : 'не загрузился из облака'
  }
}

/** Сохранить в облако (файл чата) или сделать резервную копию — в текущую папку. */
async function cloudHere() {
  const purpose = cloudPurpose.value
  cloudBusy.value = true
  cloudError.value = ''
  cloudDone.value = ''
  try {
    if (purpose.kind === 'save') {
      const { path } = await request<{ path: string }>('/api/cloud/save', 'POST', { attachmentId: purpose.attachmentId, remote: cloudRemote.value, folder: cloudPath.value })
      cloudDone.value = `Сохранено: ${cloudRemote.value}:/${path}`
    } else if (purpose.kind === 'backup') {
      const { path, size } = await request<{ path: string; size: number }>('/api/cloud/backup', 'POST', { remote: cloudRemote.value, folder: cloudPath.value || 'claude-workspace-backup' })
      cloudDone.value = `Копия базы (${formatBytes(size)}) сохранена: ${cloudRemote.value}:/${path}`
    }
    await browseCloud(cloudPath.value)
  } catch (caught) {
    if (!expireSession(caught)) cloudError.value = errorText(caught, 'Не удалось сохранить в облако.')
  } finally {
    cloudBusy.value = false
  }
}

async function addCloudRemote() {
  cloudFormBusy.value = true
  cloudFormError.value = ''
  try {
    await request('/api/cloud/remotes', 'POST', cloudForm.value)
    cloudForm.value = { name: '', kind: cloudForm.value.kind, user: '', pass: '', url: '', token: '' }
    await loadCloud()
  } catch (caught) {
    if (!expireSession(caught)) cloudFormError.value = errorText(caught, 'Не удалось подключить диск.')
  } finally {
    cloudFormBusy.value = false
  }
}

type CloudOAuthJob = { id: string; kind: string; name: string; status: string; message: string; startedAt: number }
const cloudOAuth = ref<CloudOAuthJob | null>(null)
const cloudOAuthUrl = ref('')
let cloudOAuthTimer: ReturnType<typeof setInterval> | null = null
const cloudOAuthActive = computed(() => !!cloudOAuth.value && ['starting', 'waiting', 'exchanging'].includes(cloudOAuth.value.status))

function stopCloudOAuthPoll() {
  if (cloudOAuthTimer) clearInterval(cloudOAuthTimer)
  cloudOAuthTimer = null
}

async function pollCloudOAuth() {
  try {
    const job = (await request<{ job: CloudOAuthJob | null }>('/api/cloud/oauth/status')).job
    cloudOAuth.value = job
    if (!job || !['starting', 'waiting', 'exchanging'].includes(job.status)) {
      stopCloudOAuthPoll()
      if (job?.status === 'done') {
        cloudForm.value = { name: '', kind: cloudForm.value.kind, user: '', pass: '', url: '', token: '' }
        browserDialog.value?.close()
        await loadCloud()
      }
    }
  } catch (caught) {
    stopCloudOAuthPoll()
    if (!expireSession(caught)) cloudFormError.value = errorText(caught, 'Не удалось узнать состояние входа.')
  }
}

/** v0.9.4 (2.9): вход в Google/Яндекс во встроенном браузере сервера, токен rclone получает сам. */
async function startCloudOAuth() {
  cloudFormError.value = ''
  cloudOAuthUrl.value = ''
  cloudFormBusy.value = true
  try {
    cloudOAuth.value = (await request<{ job: CloudOAuthJob }>('/api/cloud/oauth/start', 'POST', { kind: cloudForm.value.kind, name: cloudForm.value.name })).job
    if (cloudOAuth.value.status === 'waiting') void openBrowserWindow()
    stopCloudOAuthPoll()
    cloudOAuthTimer = setInterval(() => { void pollCloudOAuth() }, 2000)
  } catch (caught) {
    if (!expireSession(caught)) cloudFormError.value = errorText(caught, 'Не удалось начать вход.')
  } finally {
    cloudFormBusy.value = false
  }
}

async function completeCloudOAuth() {
  if (!cloudOAuth.value) return
  try {
    cloudOAuth.value = (await request<{ job: CloudOAuthJob }>('/api/cloud/oauth/complete', 'POST', { id: cloudOAuth.value.id, url: cloudOAuthUrl.value })).job
    await pollCloudOAuth()
  } catch (caught) {
    if (!expireSession(caught)) cloudFormError.value = errorText(caught, 'Адрес не подошёл.')
  }
}

async function cancelCloudOAuth() {
  if (!cloudOAuth.value) return
  try {
    cloudOAuth.value = (await request<{ job: CloudOAuthJob }>('/api/cloud/oauth/cancel', 'POST', { id: cloudOAuth.value.id })).job
  } catch { /* состояние обновит следующий опрос */ }
  stopCloudOAuthPoll()
}
onBeforeUnmount(stopCloudOAuthPoll)

function askRemoveCloudRemote(name: string) {
  openConfirm({
    title: 'Отключить диск?',
    text: `Диск «${name}» будет отключён от панели, ключ доступа удалится с сервера. Файлы в самом облаке не пострадают.`,
    confirmLabel: 'Отключить',
    run: async () => {
      await request('/api/cloud/remotes/' + encodeURIComponent(name), 'DELETE')
      await loadCloud()
    },
  })
}

const cloudBytes = (value: number | null | undefined) => value == null ? '—' : formatBytes(value)

function removePending(entry: PendingFile) {
  const chatId = activeId.value
  const list = pendingByChat.get(chatId)
  if (!list) return
  const index = list.indexOf(entry)
  if (index >= 0) list.splice(index, 1)
  releasePreview(entry)
  if (entry.attachment) {
    void fetch('/api/attachments/' + encodeURIComponent(entry.attachment.id), { method: 'DELETE', credentials: 'same-origin' })
  }
}

function onFilePick(event: Event) {
  const input = event.target as HTMLInputElement
  if (input.files?.length) addFiles(Array.from(input.files))
  input.value = ''
}

/** Ctrl+V со скриншотом или файлом из буфера обмена. */
function onComposerPaste(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files ?? [])
  if (!files.length) return
  event.preventDefault()
  const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '-')
  addFiles(files.map((file, index) => {
    // Скриншоты из буфера приходят с именем image.png — даём понятное.
    if (!/^image\.(png|jpe?g|gif|webp)$/i.test(file.name)) return file
    const ext = file.name.split('.').pop()
    return new File([file], `скриншот-${stamp}${index ? '-' + index : ''}.${ext}`, { type: file.type })
  }))
}

function hasDraggedFiles(event: DragEvent) {
  return Boolean(event.dataTransfer?.types.includes('Files'))
}

function onFileDragOver(event: DragEvent) {
  if (!hasDraggedFiles(event) || !activeId.value) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = outgoing.value ? 'none' : 'copy'
  fileDropActive.value = true
}

function onFileDragLeave(event: DragEvent) {
  const pane = event.currentTarget as HTMLElement
  if (!pane.contains(event.relatedTarget as Node | null)) fileDropActive.value = false
}

function onFileDrop(event: DragEvent) {
  if (!hasDraggedFiles(event)) return
  event.preventDefault()
  fileDropActive.value = false
  if (event.dataTransfer?.files.length) addFiles(Array.from(event.dataTransfer.files))
}

function pendingLabel(file: PendingFile) {
  if (file.status === 'uploading') return 'загрузка…'
  if (file.status === 'error') return file.error
  return formatBytes(file.size)
}

// ---------- Слеш-команды ----------
// Команды панели выполняются здесь, без модели и без расхода токенов. «/имя» навыка уходит на сервер,
// там подставляется текст навыка (server/utils/skills.ts). «//текст» — обычный текст, начинающийся с «/».
type SlashSuggestion = { name: string; hint: string }
type SkillInfo = { name: string; description: string; builtin?: boolean }
const panelCommandList: SlashSuggestion[] = [
  { name: 'help', hint: 'Список команд' },
  { name: 'new', hint: 'Новый чат' },
  { name: 'clear', hint: 'Новый чат (как /new)' },
  { name: 'model', hint: 'Модель: opus | sonnet | haiku | auto' },
  { name: 'effort', hint: 'Глубина: low | medium | high' },
  { name: 'mode', hint: 'Режим: chat | read | edit | server | auto | auto-full' },
  { name: 'usage', hint: 'Расход и лимиты' },
  { name: 'cost', hint: 'Расход и лимиты (как /usage)' },
  { name: 'stop', hint: 'Остановить текущий ответ' },
  { name: 'skills', hint: 'Список навыков' },
  { name: 'connectors', hint: 'Коннекторы с «Разрешать всегда»; reset — сбросить' },
  { name: 'folders', hint: 'Доверенные папки этого чата; reset — отозвать доступ' },
  { name: 'version', hint: 'Версия панели и обновления' },
]
const skillList = ref<SkillInfo[]>([])
let skillsLoadedAt = 0
const commandNotice = ref('')
const slashIndex = ref(0)
const commandPattern = /^\/([a-z0-9][a-z0-9-]{0,39})(?:\s+([\s\S]*))?$/

async function loadSkills(force = false) {
  if (!force && Date.now() - skillsLoadedAt < 60_000) return
  skillsLoadedAt = Date.now()
  try {
    skillList.value = (await request<{ skills: SkillInfo[] }>('/api/commands')).skills
  } catch (caught) {
    expireSession(caught)
  }
}

const slashSuggestions = computed<SlashSuggestion[]>(() => {
  const match = /^\/([a-z0-9-]*)$/.exec(draft.value)
  if (!match) return []
  const prefix = match[1] ?? ''
  return [
    ...panelCommandList,
    ...skillList.value.map(skill => ({
      name: skill.name,
      hint: (skill.builtin ? 'Встроенный навык' : 'Навык') + (skill.description ? ': ' + skill.description : ''),
    })),
  ].filter(item => item.name.startsWith(prefix)).slice(0, 14)
})
watch(() => draft.value.startsWith('/'), (slash) => { if (slash) void loadSkills() })
watch(slashSuggestions, () => { slashIndex.value = 0 })

function pickSuggestion(item: SlashSuggestion) {
  draft.value = '/' + item.name + ' '
  void nextTick(() => composer.value?.focus())
}

const effortAliases: Record<string, EffortChoice> = {
  low: 'low', medium: 'medium', high: 'high', быстро: 'low', вдумчиво: 'medium', глубоко: 'high',
}

/** true — команда обработана панелью (или отклонена); false — отправить как сообщение (навык). */
async function runSlashCommand(text: string): Promise<boolean> {
  const match = commandPattern.exec(text)
  if (!match) return false
  const name = match[1]!
  const arg = (match[2] ?? '').trim().toLowerCase()
  if (!panelCommandList.some(command => command.name === name)) {
    await loadSkills(true)
    if (skillList.value.some(skill => skill.name === name)) return false
    error.value = `Неизвестная команда /${name}. Список — /help. Чтобы отправить текст, начинающийся с «/», начните его с «//».`
    return true
  }
  const fail = (message: string) => { error.value = message; return true }
  const done = (notice = '') => {
    draft.value = ''
    draftsByChat.delete(activeId.value)
    error.value = ''
    commandNotice.value = notice
    return true
  }
  const busy = 'Дождитесь окончания ответа или остановите его командой /stop.'
  switch (name) {
    case 'help':
      await loadSkills(true)
      return done('Команды панели:\n' + panelCommandList.map(item => '/' + item.name + ' — ' + item.hint).join('\n')
        + (skillList.value.length ? '\n\nНавыки:\n' + skillList.value.map(skill => '/' + skill.name
          + (skill.description ? ' — ' + skill.description : '')).join('\n') : '')
        + '\n\nТекст, начинающийся с «/», отправляйте с двумя слешами: //etc/hosts')
    case 'new':
    case 'clear':
      done()
      await createChat(activeChat.value?.groupId)
      return true
    case 'model': {
      if (outgoing.value) return fail(busy)
      const value = (arg === 'auto' || arg === '' ? '' : arg) as ModelChoice
      if (!visibleModels.value.some(option => option.value === value)) {
        return fail('Модели «' + arg + '» нет или она недоступна учётке. Доступны: '
          + visibleModels.value.map(option => option.value || 'auto').join(', ') + '.')
      }
      selectedModel.value = value
      void rememberChatSettings()
      return done('Модель: ' + (visibleModels.value.find(option => option.value === value)?.label ?? value) + '.')
    }
    case 'effort': {
      if (outgoing.value) return fail(busy)
      const value = effortAliases[arg]
      const option = visibleEfforts.value.find(item => item.value === value)
      if (!option) return fail('Укажите глубину: ' + visibleEfforts.value.map(item => item.value).join(', ') + '.')
      selectedEffort.value = option.value
      void rememberChatSettings()
      return done('Глубина: ' + option.label + '.')
    }
    case 'mode': {
      if (outgoing.value) return fail(busy)
      const value = arg === 'chat' ? '' : arg
      const option = visibleModes.value.find(item => item.value === value)
      if (!option || (value && !projectAvailable.value)) {
        return fail('Режима «' + arg + '» нет или он недоступен. Доступны: '
          + (projectAvailable.value ? visibleModes.value.map(item => item.value || 'chat') : ['chat']).join(', ') + '.')
      }
      projectMode.value = option.value as ProjectMode | ''
      void rememberChatSettings()
      return done('Режим: ' + option.label + '.')
    }
    case 'usage':
    case 'cost':
      if (!canSeeUsage.value) return fail('Учётке не разрешено смотреть расход.')
      done()
      openSettings('usage')
      return true
    case 'stop':
      if (!outgoing.value || outgoing.value.chatId !== activeId.value) return done('Сейчас в этом чате нет ответа.')
      done()
      await stopReply()
      return true
    case 'skills':
      await loadSkills(true)
      return done((skillList.value.length
        ? 'Навыки:\n' + skillList.value.map(skill => '/' + skill.name + (skill.builtin ? ' (встроенный)' : '')
          + (skill.description ? ' — ' + skill.description : '')).join('\n')
        : 'Навыков пока нет.')
        + '\n\nСвой навык можно создать командой /skill-creator <что он должен делать> (режим «Сервер»). '
        + 'Навыки хранятся в /opt/claude-workspace/skills/<имя>/SKILL.md, вне сборки и исходников панели.')
    case 'connectors': {
      try {
        if (arg === 'reset') {
          await request('/api/connectors', 'DELETE')
          return done('Разрешения «Разрешать всегда» для коннекторов сброшены: каждый вызов снова будет спрашивать подтверждение.')
        }
        const { allowed } = await request<{ allowed: { server: string; tool: string }[] }>('/api/connectors')
        return done((allowed.length
          ? 'Разрешено всегда:\n' + allowed.map(item => item.server.replace(/^claude\.ai\s+/i, '') + ' → '
            + item.tool.replace(/^mcp__.+?__/, '')).join('\n') + '\n\nСбросить: /connectors reset'
          : 'Ни одному инструменту коннекторов не разрешено работать без подтверждения.')
          + '\n\nКоннекторы подключаются на claude.ai → Настройки → Коннекторы и работают во всех режимах проекта, а в «Обычном чате» — только у администраторов.')
      } catch (caught) {
        if (!expireSession(caught)) error.value = errorText(caught, 'Не удалось получить настройки коннекторов.')
        return true
      }
    }
    case 'folders': {
      const chatPath = '/api/chats/' + encodeURIComponent(activeId.value) + '/folders'
      try {
        if (arg === 'reset') {
          await request(chatPath, 'DELETE')
          return done('Доступ ко всем папкам этого чата отозван. Claude снова попросит разрешение, если папка понадобится.')
        }
        const { folders, area } = await request<{ folders: string[]; area: string | null }>(chatPath)
        return done((folders.length
          ? 'Разрешённые папки этого чата:\n' + folders.join('\n') + '\n\nОтозвать: /folders reset'
          : 'В этом чате пока нет разрешённых папок.')
          + '\n\nВ «Обычном чате» Claude просит доступ к папке, и после вашего «Разрешить» может создавать, править и удалять '
          + 'в ней файлы до конца чата. '
          + (area ? 'Ваши папки — внутри ' + area + '.' : 'Файлы панели и ядро защищены от изменений.'))
      } catch (caught) {
        if (!expireSession(caught)) error.value = errorText(caught, 'Не удалось получить список папок.')
        return true
      }
    }
    case 'version': {
      await loadInstance()
      const info = instance.value
      if (!info) return fail('Не удалось узнать версию панели.')
      return done('Версия панели: ' + info.version + (info.revision ? ' (' + info.revision + ')' : '')
        + (info.update
          ? (info.latest ? '\nПоследняя в репозитории: ' + info.latest + (info.updateAvailable ? ' — доступно обновление (Настройки → «Обновления» или попросите Claude).' : ' — у вас последняя.') : '\nОбновления ещё не проверялись: Настройки → «Обновления».')
          : ''))
    }
  }
  return false
}

async function sendMessage() {
  const typed = draft.value.trim()
  if (activeId.value && typed.startsWith('/') && !typed.startsWith('//') && await runSlashCommand(typed)) return
  commandNotice.value = ''
  if (!canSend.value) return
  const chatId = activeId.value
  const content = draft.value.trim()
  const project = projectAvailable.value ? projectMode.value : ''
  const version = workspaceVersion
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
    if (version !== workspaceVersion || expireSession(caught)) return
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
    if (version === workspaceVersion) outgoing.value = null
  }
  // Ответ потратил часть лимита — обновляем индикатор (сервер уже сбросил кэш).
  if (version === workspaceVersion) void refreshLimits()
  if (version !== workspaceVersion) return
  // Сообщение не приняли, а открыт уже другой чат — текст дождётся возвращения в этот.
  if (keepDraft && activeId.value !== chatId && !draftsByChat.get(chatId)) draftsByChat.set(chatId, content)
  // Сообщение не приняли — возвращаем файлы в поле ввода, иначе освобождаем превью.
  if (keepDraft) pendingList(chatId).unshift(...sending)
  else sending.forEach(releasePreview)
  try {
    const titleVersion = chatTitleVersion
    const list = await request<ChatListResponse>('/api/chats')
    if (version !== workspaceVersion) return
    replaceChatList(list, titleVersion)
  } catch (caught) {
    if (version !== workspaceVersion || expireSession(caught)) return
    failure ||= 'Не удалось обновить список чатов.'
  }
  if (activeId.value === chatId) {
    await selectChat(chatId)
    if (keepDraft && activeId.value === chatId && version === workspaceVersion && !draft.value) draft.value = content
    if (failure && activeId.value === chatId && version === workspaceVersion) error.value = failure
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

function onComposerKey(event: KeyboardEvent) {
  const suggestions = slashSuggestions.value
  if (suggestions.length && !event.isComposing) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      slashIndex.value = (slashIndex.value + step + suggestions.length) % suggestions.length
      return
    }
    const selected = suggestions[slashIndex.value] ?? suggestions[0]!
    // Tab всегда дополняет; Enter дополняет, пока имя команды введено не полностью.
    if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && draft.value !== '/' + selected.name)) {
      event.preventDefault()
      pickSuggestion(selected)
      return
    }
  }
  if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.isComposing) return
  // На телефоне Enter переносит строку: другого способа на экранной клавиатуре нет. Отправка — кнопкой.
  if (window.matchMedia('(pointer: coarse)').matches) return
  event.preventDefault()
  void sendMessage()
}

async function copyMessage(message: Message) {
  try {
    await navigator.clipboard.writeText(message.content)
    copyLabel.value = message.id
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copyLabel.value = '' }, 1800)
  } catch {
    error.value = 'Браузер не дал доступ к буферу обмена.'
  }
}

onMounted(() => {
  takeSetupKey()
  // Восстанавливаем выбор модели и уровня вовлечённости из прошлого визита.
  try {
    const model = localStorage.getItem('cw-model') as ModelChoice | null
    if (model !== null && (modelOptions.some(option => option.value === model) || /^m:[\w.:/@+-]{1,120}$/.test(model))) selectedModel.value = model
    const effort = localStorage.getItem('cw-effort') as EffortChoice | null
    if (effort && effortOptions.some(option => option.value === effort)) selectedEffort.value = effort
  } catch { /* localStorage недоступен — используем значения по умолчанию */ }
  try {
    loginName.value = localStorage.getItem('workspace-login') ?? ''
    sidebarCollapsed.value = localStorage.getItem('cw-sidebar-collapsed') === '1'
    const saved = JSON.parse(localStorage.getItem('cw-collapsed-groups') || '[]') as unknown
    if (Array.isArray(saved)) collapsedGroups.value = saved.filter((item): item is string => typeof item === 'string').slice(0, 200)
  } catch { /* ignore */ }
  try {
    const saved = JSON.parse(localStorage.getItem('cw-prefs') || 'null') as Prefs | null
    if (saved && themeOptions.some(item => item.key === saved.theme)) prefs.value = { ...prefs.value, ...saved }
  } catch { /* ignore */ }
  darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
  darkQuery.addEventListener('change', () => { if (prefs.value.theme === 'system') applyPrefs(prefs.value, true) })
  applyPrefs(prefs.value)
  document.addEventListener('click', closeChatMenu)
  document.addEventListener('keydown', onGlobalKey)
  void loadSession()
})
watch(selectedModel, (value) => { try { localStorage.setItem('cw-model', value) } catch { /* ignore */ } })
watch(selectedEffort, (value) => { try { localStorage.setItem('cw-effort', value) } catch { /* ignore */ } })
watch(sidebarCollapsed, (value) => { try { localStorage.setItem('cw-sidebar-collapsed', value ? '1' : '0') } catch { /* ignore */ } })
watch(collapsedGroups, (value) => { try { localStorage.setItem('cw-collapsed-groups', JSON.stringify(value)) } catch { /* ignore */ } })

function onGlobalKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && chatMenu.value) chatMenu.value = null
  // Ctrl+B / ⌘+B — скрыть или показать левое меню.
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyB'
    && session.value?.authenticated) {
    event.preventDefault()
    toggleSidebar()
  }
}

onBeforeUnmount(() => {
  document.removeEventListener('click', closeChatMenu)
  document.removeEventListener('keydown', onGlobalKey)
  streamController?.abort()
  stopClaudeTerminal()
  if (copyTimer) clearTimeout(copyTimer)
  if (instanceTimer) clearTimeout(instanceTimer)
})

/* ---------- Браузер сервера (0.9.3) ---------- */
type BrowserInfo = { state: 'unavailable' | 'not-installed' | 'stopped' | 'running' | 'error'; message: string; startedAt: string | null; path: string }
const browserAllowed = computed(() => Boolean(currentUser.value?.primary))
const browserDialog = ref<HTMLDialogElement | null>(null)
const browserUrl = ref('')
const browserBusy = ref(false)
const browserError = ref('')
const browserInfo = ref<BrowserInfo | null>(null)
// Мини-диагностика (0.9.4): показывается при ошибке запуска или по кнопке «Диагностика».
type BrowserCheck = { id: string; ok: boolean; text: string }
const browserChecks = ref<BrowserCheck[]>([])
const browserDiagBusy = ref(false)
// Предупреждение от запущенного браузера (например, сетевые ограничения не применились).
const browserWarning = computed(() => browserInfo.value?.state === 'running' ? browserInfo.value.message : '')
// Размер окна: «window» — большое окно с ручкой изменения размера, «max» — на всё окно вкладки.
// Отдельно — настоящий полноэкранный режим (Fullscreen API) для обёртки окна.
type BrowserSize = 'window' | 'max'
const browserShell = ref<HTMLElement | null>(null)
const browserSize = ref<BrowserSize>('window')
const browserFullscreen = ref(false)

function setBrowserSize(size: BrowserSize) {
  browserSize.value = size
  try { localStorage.setItem('cw-browser-size', size) } catch { /* приватный режим: просто не запоминаем */ }
}

function toggleBrowserSize() {
  setBrowserSize(browserSize.value === 'max' ? 'window' : 'max')
}

async function toggleBrowserFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await browserShell.value?.requestFullscreen()
  } catch {
    browserError.value = 'Браузер не разрешил полноэкранный режим. Используйте «Развернуть».'
  }
}

function onBrowserFullscreenChange() {
  browserFullscreen.value = Boolean(document.fullscreenElement && document.fullscreenElement === browserShell.value)
}

function openBrowserTab() {
  if (browserUrl.value) window.open(browserUrl.value, '_blank', 'noopener')
}

onMounted(() => {
  try {
    if (localStorage.getItem('cw-browser-size') === 'max') browserSize.value = 'max'
  } catch { /* нет доступа к localStorage */ }
  document.addEventListener('fullscreenchange', onBrowserFullscreenChange)
})
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onBrowserFullscreenChange))

async function loadBrowserDiag() {
  browserDiagBusy.value = true
  try {
    browserChecks.value = (await request<{ checks: BrowserCheck[] }>('/api/browser/diag')).checks
  } catch (caught) {
    if (!expireSession(caught)) browserChecks.value = [{ id: 'diag', ok: false, text: errorText(caught, 'Диагностика недоступна.') }]
  } finally {
    browserDiagBusy.value = false
  }
}

function toggleBrowserDiag() {
  if (browserChecks.value.length) browserChecks.value = []
  else void loadBrowserDiag()
}

async function openBrowserWindow() {
  browserError.value = ''
  browserUrl.value = ''
  browserChecks.value = []
  if (!browserDialog.value?.open) browserDialog.value?.showModal()
  browserBusy.value = true
  try {
    const result = await request<{ status: BrowserInfo; url: string | null }>('/api/browser/session', 'POST', {})
    browserInfo.value = result.status
    browserUrl.value = result.url || ''
  } catch (caught) {
    if (!expireSession(caught)) {
      browserError.value = errorText(caught, 'Не удалось открыть браузер сервера.')
      void loadBrowserDiag()
    }
  } finally {
    browserBusy.value = false
  }
}

async function resetBrowserProfileWindow() {
  if (!window.confirm('Очистить профиль браузера? Все входы на сайты (Google, Яндекс, claude.ai и другие) сбросятся, вкладки закроются. Прошлый профиль сохранится на сервере до следующей очистки.')) return
  browserBusy.value = true
  browserError.value = ''
  try {
    browserInfo.value = await request<BrowserInfo>('/api/browser/reset-profile', 'POST', {})
    browserUrl.value = ''
    browserError.value = ''
    browserChecks.value = []
  } catch (caught) {
    if (!expireSession(caught)) browserError.value = errorText(caught, 'Не удалось очистить профиль.')
  } finally {
    browserBusy.value = false
  }
}

// Стартовые страницы (0.9.4): хранит сервер, применяются при следующем запуске браузера.
const browserPagesOpen = ref(false)
const browserPagesText = ref('')
const browserPagesNote = ref('')
const browserPagesBusy = ref(false)

async function toggleBrowserPages() {
  if (browserPagesOpen.value) { browserPagesOpen.value = false; return }
  browserPagesNote.value = ''
  browserPagesBusy.value = true
  try {
    const result = await request<{ urls: string[] }>('/api/browser/start-pages')
    browserPagesText.value = result.urls.join('\n')
    browserPagesOpen.value = true
  } catch (caught) {
    if (!expireSession(caught)) browserError.value = errorText(caught, 'Не удалось прочитать стартовые страницы.')
  } finally {
    browserPagesBusy.value = false
  }
}

async function saveBrowserPages() {
  browserPagesBusy.value = true
  browserPagesNote.value = ''
  try {
    const urls = browserPagesText.value.split(/\s+/).map(url => url.trim()).filter(Boolean)
    const result = await request<{ urls: string[] }>('/api/browser/start-pages', 'POST', { urls })
    browserPagesText.value = result.urls.join('\n')
    browserPagesNote.value = result.urls.length
      ? 'Сохранено. Страницы откроются при следующем запуске браузера (после «Остановить»).'
      : 'Сохранено: при запуске будет открываться новая вкладка.'
  } catch (caught) {
    if (!expireSession(caught)) browserPagesNote.value = errorText(caught, 'Не удалось сохранить.')
  } finally {
    browserPagesBusy.value = false
  }
}

function closeBrowserWindow() {
  // Окно только скрывается: браузер продолжает работать для агента. Остановка — отдельной кнопкой.
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  browserUrl.value = ''
  browserDialog.value?.close()
}

async function stopBrowserWindow() {
  browserBusy.value = true
  browserError.value = ''
  try {
    browserInfo.value = await request<BrowserInfo>('/api/browser/stop', 'POST', {})
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    browserUrl.value = ''
    browserDialog.value?.close()
  } catch (caught) {
    if (!expireSession(caught)) browserError.value = errorText(caught, 'Не удалось остановить браузер.')
  } finally {
    browserBusy.value = false
  }
}
</script>

<template>
  <main v-if="sessionLoading || !session?.authenticated" class="access-shell">
    <div class="access-intro">
      <div class="brand" aria-label="Claude Workspace">
        <span class="brand-mark"><BrandMark /></span>
        <span class="brand-word"><span><strong>Claude</strong> Workspace</span><small>рабочее пространство</small></span>
      </div>
      <div class="access-title">
        <div class="access-rule" aria-hidden="true"></div>
        <h1><span>Рабочее</span> <span>пространство</span> <span>для Claude.</span></h1>
        <p>Обсуждайте задачи, разбирайте код и возвращайтесь к предыдущим чатам.</p>
      </div>
    </div>

    <div class="access-content">
      <div v-if="sessionLoading" class="access-card" role="status">
        <span class="loading-symbol" aria-hidden="true"></span>
        <p>Проверяем сеанс…</p>
      </div>
      <div v-else class="access-card">
        <p class="section-label">CLAUDE WORKSPACE</p>
        <h2>{{ session?.setup ? 'Первый вход' : 'Вход' }}</h2>
        <p v-if="!session && loginError" class="notice notice-error" role="alert">{{ loginError }}</p>
        <button v-if="!session" class="button primary" type="button" @click="loadSession">Повторить проверку</button>
        <form v-else-if="session.setup" class="access-form" @submit.prevent="completeSetup">
          <p class="notice">Первый вход. Придумайте пароль главной учётной записи <strong>admin</strong>: у неё полный доступ к панели и серверу.</p>
          <template v-if="!setupKey">
            <label for="setup-key">Ключ из ссылки установщика</label>
            <input id="setup-key" v-model="setupKey" type="text" autocomplete="off" spellcheck="false" placeholder="Ключ после ?key= в ссылке" required>
          </template>
          <label for="setup-password">Новый пароль</label>
          <input id="setup-password" v-model="setupPassword" type="password" autocomplete="new-password" placeholder="От 12 символов" minlength="12" required>
          <label for="setup-password2">Повторите пароль</label>
          <input id="setup-password2" v-model="setupPassword2" type="password" autocomplete="new-password" placeholder="Ещё раз" minlength="12" required>
          <p v-if="setupError" class="notice notice-error" role="alert">{{ setupError }}</p>
          <button class="button primary" type="submit" :disabled="setupBusy || !setupPassword || !setupKey">
            {{ setupBusy ? 'Создаём…' : 'Создать администратора' }}
            <span aria-hidden="true">↗</span>
          </button>
          <p class="connection-copy">Логин для входа — <code>admin</code>. Пароль сохраните в менеджере паролей. Ссылка установщика после этого перестанет работать.</p>
        </form>
        <template v-else-if="!session.ready">
          <p class="notice">Пароль для входа ещё не настроен. Откройте ссылку, которую вывел установщик, или выполните на сервере <code>sudo cw-admin setup-link</code>.</p>
          <button class="button primary" type="button" @click="loadSession">Повторить проверку</button>
        </template>
        <form v-else class="access-form" @submit.prevent="signIn">
          <label for="login-name">Логин</label>
          <input
            id="login-name"
            v-model="loginName"
            type="text"
            name="username"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            maxlength="32"
            placeholder="admin (можно оставить пустым)"
          >
          <label for="password">Пароль</label>
          <input
            id="password"
            v-model="password"
            type="password"
            name="password"
            autocomplete="current-password"
            placeholder="Введите пароль"
            required
          >
          <p v-if="loginError" class="notice notice-error" role="alert">{{ loginError }}</p>
          <button class="button primary" type="submit" :disabled="loginBusy || !password">
            {{ loginBusy ? 'Входим…' : 'Войти' }}
            <span aria-hidden="true">↗</span>
          </button>
        </form>
      </div>
      <MadeBy class="access-made-by" />
    </div>
  </main>

  <div v-else class="workspace" :class="{ 'sidebar-collapsed': sidebarCollapsed }" @keydown.esc="sidebarOpen = false">
    <button v-if="sidebarOpen" class="sidebar-overlay" type="button" aria-label="Закрыть список чатов" @click="sidebarOpen = false"></button>
    <aside id="chat-sidebar" class="sidebar" :class="{ 'sidebar-open': sidebarOpen }" aria-label="Рабочее пространство">
      <div class="sidebar-top">
        <div class="brand" aria-label="Claude Workspace">
          <span class="brand-mark"><BrandMark /></span>
          <span class="brand-word"><span><strong>Claude</strong> Workspace</span><small>рабочее пространство</small></span>
        </div>
        <button class="sidebar-hide" type="button" title="Скрыть меню (Ctrl+B)" aria-label="Скрыть меню" @click="toggleSidebar">«</button>
      </div>
      <div class="new-chat-row">
        <button class="button new-chat" type="button" :disabled="createBusy" @click="createChat()">
          <span aria-hidden="true">+</span>
          {{ createBusy ? 'Создаём чат…' : 'Новый чат' }}
        </button>
        <button class="new-group" type="button" title="Новая группа" aria-label="Новая группа" @click="openNameDialog({ kind: 'group-create', id: '' })">
          <span aria-hidden="true">⊞</span>
        </button>
      </div>
      <div class="chat-search">
        <label for="chat-search" class="sr-only">Поиск по чатам</label>
        <input id="chat-search" v-model="searchQuery" type="search" maxlength="100" placeholder="Поиск по чатам…" autocomplete="off" @keydown.esc="searchQuery = ''">
      </div>
      <nav v-if="searching" class="chat-list" aria-label="Результаты поиска" @scroll.passive="onSidebarScroll">
        <p v-if="searchBusy" class="sidebar-note" role="status">Ищем…</p>
        <p v-else-if="!foundChats.length" class="sidebar-note" role="status">Ничего не найдено.</p>
        <ul v-else>
          <li v-for="found in foundChats" :key="found.chat.id" class="chat-item">
            <button class="chat-link" :class="{ 'chat-link-active': activeId === found.chat.id }" type="button" @click="selectChat(found.chat.id)">
              <span class="chat-link-title">{{ found.chat.title }}</span>
              <span class="chat-link-date">{{ found.snippet || formatDate(found.chat.updatedAt) }}</span>
            </button>
          </li>
        </ul>
      </nav>
      <section v-show="!searching" class="agent-list" aria-labelledby="agents-title" @scroll.passive="onSidebarScroll">
        <div class="section-head">
          <button class="section-toggle" type="button" :aria-expanded="agentsOpen" @click="agentsOpen = !agentsOpen">
            <span class="section-caret" aria-hidden="true">{{ agentsOpen ? '▾' : '▸' }}</span>
            <span id="agents-title" class="section-name">Агенты</span>
            <span class="section-count">{{ agents.length }}</span>
          </button>
          <button class="item-menu-trigger agent-add" type="button" title="Новый агент" aria-label="Новый агент" @click="openAgentEditor()">+</button>
        </div>
        <ul v-if="agentsOpen">
          <li v-if="!agents.length" class="sidebar-note section-empty">Агент — это сохранённая инструкция с режимом и моделью. Нажмите «+».</li>
          <li v-for="agent in agents" :key="agent.id">
            <div class="chat-item agent-item">
            <button
              class="chat-link agent-link"
              type="button"
              :disabled="createBusy"
              :title="(agent.description || agent.name) + ' · ' + agentModeLabel(agent.mode) + ' · открыть основной чат'"
              @click="openAgent(agent)"
            >
              <span class="chat-link-title"><span class="agent-icon" aria-hidden="true">{{ agent.icon }}</span>{{ agent.name }}</span>
              <span class="chat-link-date">{{ agentModeLabel(agent.mode) }}</span>
            </button>
            <div class="item-menu-wrap chat-menu-wrap">
              <button
                class="item-menu-trigger"
                :class="{ 'item-menu-open': chatMenu?.kind === 'agent' && chatMenu.id === agent.id }"
                type="button"
                :aria-label="'Действия с агентом ' + agent.name"
                :aria-expanded="chatMenu?.kind === 'agent' && chatMenu.id === agent.id"
                @click="toggleChatMenu('agent', agent.id)"
              >⋯</button>
              <div v-if="chatMenu?.kind === 'agent' && chatMenu.id === agent.id" class="item-menu" role="menu">
                <button type="button" role="menuitem" @click="startAgent(agent)">Новый чат с агентом</button>
                <button type="button" role="menuitem" @click="openAgentEditor(agent)">Изменить</button>
                <button type="button" role="menuitem" @click="openAgentEditor(agent, true)">Копировать</button>
                <button type="button" role="menuitem" class="item-menu-danger" @click="askDeleteAgent(agent)">Удалить</button>
              </div>
            </div>
            <button
              v-if="chatsOfAgent(agent).length"
              type="button"
              class="agent-expand"
              :aria-expanded="expandedAgents.includes(agent.id)"
              :aria-label="'Чаты агента ' + agent.name + ': ' + chatsOfAgent(agent).length"
              title="Чаты агента"
              @click="toggleAgentChats(agent.id)"
            >{{ expandedAgents.includes(agent.id) ? '▾' : '▸' }} {{ chatsOfAgent(agent).length }}</button>
            </div>
            <ul v-if="expandedAgents.includes(agent.id)" class="agent-chats">
              <li v-for="chat in chatsOfAgent(agent)" :key="chat.id">
                <button type="button" class="agent-chat" :class="{ 'chat-link-active': activeId === chat.id }" :title="chat.title" @click="selectChat(chat.id)">
                  <span class="agent-chat-title">{{ chat.title }}</span>
                  <small>{{ formatDate(chat.updatedAt) }}</small>
                </button>
                <span v-if="agent.mainChatId === chat.id" class="agent-pin" title="Основной чат агента" aria-label="Основной чат">📌</span>
                <button v-else type="button" class="agent-pin agent-pin-set" title="Сделать основным" :aria-label="'Сделать основным: ' + chat.title" @click="makeMainChat(agent.id, chat.id)">📌</button>
              </li>
            </ul>
          </li>
        </ul>
      </section>
      <nav v-show="!searching" class="chat-list" aria-label="Чаты" @scroll.passive="onSidebarScroll">
        <p v-if="listLoading && !chats.length" class="sidebar-note" role="status">Загружаем чаты…</p>
        <p v-else-if="!chats.length && !groups.length" class="sidebar-note">Здесь появятся ваши чаты.</p>
        <template v-else>
        <section
          v-for="section in chatSections"
          :key="section.id || 'loose'"
          class="chat-section"
          :class="{ 'chat-section-drop': dragChatId && dropTarget === section.id }"
          @dragover="onSectionDragOver($event, section.id)"
          @dragleave.self="dropTarget = null"
          @drop.prevent="onSectionDrop(section.id)"
        >
          <div class="section-head">
            <button
              v-if="section.id && section.id !== pinnedSection"
              class="section-toggle"
              type="button"
              :aria-expanded="!collapsedGroups.includes(section.id)"
              @click="toggleGroup(section.id)"
            >
              <span class="section-caret" aria-hidden="true">{{ collapsedGroups.includes(section.id) ? '▸' : '▾' }}</span>
              <span class="section-name">{{ section.name }}</span>
              <span class="section-count">{{ section.chats.length }}</span>
            </button>
            <p v-else class="section-label">{{ section.name.toUpperCase() }}</p>
            <div v-if="section.id && section.id !== pinnedSection" class="item-menu-wrap">
              <button
                class="item-menu-trigger"
                type="button"
                :aria-label="'Действия с группой ' + section.name"
                :aria-expanded="chatMenu?.kind === 'group' && chatMenu.id === section.id"
                @click="toggleChatMenu('group', section.id)"
              >⋯</button>
              <div v-if="chatMenu?.kind === 'group' && chatMenu.id === section.id" class="item-menu" role="menu">
                <button type="button" role="menuitem" @click="createChat(section.id)">Новый чат в группе</button>
                <button type="button" role="menuitem" @click="openNameDialog({ kind: 'group-rename', id: section.id }, section.name)">Переименовать</button>
                <button type="button" role="menuitem" class="item-menu-danger" @click="askDeleteGroup(section.id)">Удалить группу</button>
              </div>
            </div>
          </div>
          <ul v-if="!section.id || !collapsedGroups.includes(section.id)">
            <li v-if="section.id && !section.chats.length" class="sidebar-note section-empty">Пусто. Перетащите сюда чат.</li>
            <li
              v-for="chat in section.chats"
              :key="chat.id"
              class="chat-item"
              :class="{ 'chat-item-dragging': dragChatId === chat.id }"
              draggable="true"
              @dragstart="onChatDragStart($event, chat.id)"
              @dragend="onChatDragEnd"
            >
              <button
                class="chat-link"
                :class="{ 'chat-link-active': activeId === chat.id }"
                :aria-current="activeId === chat.id ? 'page' : undefined"
                type="button"
                @click="selectChat(chat.id)"
              >
                <span class="chat-link-title">
                  <span
                    v-if="chat.serverAccess"
                    class="chat-server-badge"
                    :class="{ 'chat-server-badge-live': serverLock?.chatId === chat.id }"
                    :title="serverLock?.chatId === chat.id
                      ? 'Сейчас работает с сервером (монопольно): другие чаты ждут'
                      : 'В этом чате был доступ к серверу (команды от root)'"
                    aria-label="Доступ к серверу"
                  >⚡</span><span
                    v-if="runOf(chat.id) || outgoing?.chatId === chat.id"
                    class="chat-run-badge"
                    :class="{ 'chat-run-badge-ask': runOf(chat.id)?.awaitingApproval }"
                    :title="runOf(chat.id)?.awaitingApproval ? 'Claude ждёт вашего подтверждения'
                      : (runOf(chat.id)?.background || (outgoing?.chatId === chat.id && outgoing?.background))
                        ? 'Ответ идёт в фоне на сервере' : 'Claude отвечает'"
                    :aria-label="runOf(chat.id)?.awaitingApproval ? 'Ждёт подтверждения' : 'Идёт ответ'"
                  >{{ runOf(chat.id)?.awaitingApproval ? '?' : '●' }}</span><span
                    v-if="agentById(chat.agentId) && !chat.title.startsWith(agentById(chat.agentId)!.icon)"
                    class="agent-icon"
                    :title="'Агент «' + agentById(chat.agentId)!.name + '»'"
                  >{{ agentById(chat.agentId)!.icon }}</span><span v-if="isMainChat(chat)" class="agent-icon" title="Основной чат агента">📌</span>{{ chat.title }}
                </span>
                <span class="chat-link-date">{{ formatDate(chat.updatedAt) }}</span>
              </button>
              <div class="item-menu-wrap chat-menu-wrap">
                <button
                  class="item-menu-trigger"
                  :class="{ 'item-menu-open': chatMenu?.kind === 'chat' && chatMenu.id === chat.id }"
                  type="button"
                  :aria-label="'Действия с чатом ' + chat.title"
                  :aria-expanded="chatMenu?.kind === 'chat' && chatMenu.id === chat.id"
                  @click="toggleChatMenu('chat', chat.id)"
                >⋯</button>
                <div v-if="chatMenu?.kind === 'chat' && chatMenu.id === chat.id" class="item-menu" role="menu">
                  <template v-if="!chatMenu?.moving">
                    <button type="button" role="menuitem" @click="togglePin(chat.id)">{{ chat.pinned ? 'Открепить' : 'Закрепить наверху' }}</button>
                    <button v-if="agentById(chat.agentId) && !isMainChat(chat)" type="button" role="menuitem" @click="makeMainChat(chat.agentId!, chat.id)">Сделать основным для агента</button>
                    <button type="button" role="menuitem" @click="openRenameChat(chat.id)">Переименовать</button>
                    <button type="button" role="menuitem" @click="chatMenu = { kind: 'chat', id: chat.id, moving: true }">Переместить в группу ›</button>
                    <button type="button" role="menuitem" class="item-menu-danger" :disabled="chatIsBusy(chat.id)" @click="askDeleteChat(chat.id)">Удалить</button>
                  </template>
                  <template v-else>
                    <button type="button" role="menuitem" class="item-menu-back" @click="chatMenu = { kind: 'chat', id: chat.id }">‹ Назад</button>
                    <button
                      v-for="group in groups"
                      :key="group.id"
                      type="button"
                      role="menuitem"
                      :disabled="chat.groupId === group.id"
                      @click="moveChatTo(chat.id, group.id)"
                    >{{ group.name }}</button>
                    <button v-if="chat.groupId" type="button" role="menuitem" @click="moveChatTo(chat.id, null)">Без группы</button>
                    <button type="button" role="menuitem" @click="openNameDialog({ kind: 'group-create', id: chat.id })">+ Новая группа…</button>
                  </template>
                </div>
              </div>
            </li>
          </ul>
        </section>
        </template>
      </nav>
      <button
        v-if="instance?.update && (instance.updateAvailable || instance.operation?.state === 'running')"
        class="update-badge"
        type="button"
        aria-haspopup="dialog"
        @click="openSettings('updates')"
      >
        <span aria-hidden="true">⬆</span>
        {{ instance.operation?.state === 'running' ? 'Идёт обновление…' : 'Доступна версия ' + instance.latest }}
      </button>
      <footer class="sidebar-footer">
        <span class="account-mark" aria-hidden="true">{{ (currentUser?.displayName || 'W').slice(0, 1).toUpperCase() }}</span>
        <span class="account-label" :title="currentUser ? currentUser.username : ''">{{ currentUser?.displayName || 'Рабочий сеанс' }}</span>
        <div class="sidebar-tools" role="toolbar" aria-label="Инструменты панели">
          <button
            v-if="browserAllowed"
            class="sidebar-tool"
            type="button"
            aria-haspopup="dialog"
            aria-label="Браузер сервера"
            data-tip="Браузер сервера · тот же IP, что у Claude"
            @click="openBrowserWindow"
          ><span aria-hidden="true">🌐</span></button>
          <button
            class="sidebar-tool"
            type="button"
            aria-haspopup="dialog"
            aria-label="Настройки"
            data-tip="Настройки"
            @click="openConnectionSettings"
          ><span aria-hidden="true">⚙</span></button>
          <button
            class="sidebar-tool"
            type="button"
            aria-label="Выйти"
            data-tip="Выйти из панели"
            @click="signOut"
          ><span aria-hidden="true">⏻</span></button>
        </div>
      </footer>
      <MadeBy class="sidebar-made-by" />
    </aside>

    <main
      class="chat-pane"
      :class="{ 'file-drop-active': fileDropActive }"
      @dragover="onFileDragOver"
      @dragleave="onFileDragLeave"
      @drop="onFileDrop"
    >
      <div v-if="fileDropActive" class="file-drop-hint" aria-hidden="true">
        <span>{{ outgoing ? 'Дождитесь ответа Claude' : 'Отпустите, чтобы приложить файлы' }}</span>
      </div>
      <header class="chat-header">
        <div class="chat-heading">
          <button
            class="mobile-menu"
            :class="{ 'menu-toggle-visible': sidebarCollapsed }"
            type="button"
            aria-label="Список чатов"
            title="Показать или скрыть меню (Ctrl+B)"
            aria-controls="chat-sidebar"
            :aria-expanded="sidebarOpen || !sidebarCollapsed"
            @click="toggleSidebar"
          >☰</button>
          <h1>{{ activeChat?.title || 'Рабочее пространство' }}</h1>
          <button
            v-if="activeChat"
            class="rename-trigger"
            type="button"
            aria-label="Переименовать чат"
            aria-haspopup="dialog"
            title="Переименовать чат"
            @click="openRenameChat()"
          >
            <span aria-hidden="true">✎</span>
            <span class="rename-caption">Переименовать</span>
          </button>
        </div>
        <div class="header-right">
          <button
            v-if="headerWindows.length || planLimitsState?.blockedUntil"
            class="limits-chip"
            :class="'limits-' + limitsLevel"
            type="button"
            aria-haspopup="dialog"
            :title="limitsTooltip"
            @click="openUsageSettings"
          >
            <span v-if="planLimitsState?.blockedUntil" class="limits-item">лимит · {{ formatReset(planLimitsState.blockedUntil) }}</span>
            <template v-else>
              <span v-for="item in headerWindows" :key="item.key" class="limits-item">
                <span class="limits-name">{{ windowShortLabel(item) }}</span>
                <span class="limits-bar" :class="severityClass(item.severity)" aria-hidden="true"><span :style="{ width: item.percent + '%' }"></span></span>
                {{ formatPercent(item.percent) }}
              </span>
            </template>
          </button>
          <div class="status" :class="{ 'status-ready': assistant?.ready }" role="status">
            <span class="status-dot" aria-hidden="true"></span>
            {{ statusLabel }}
            <span v-if="currentModelLabel" class="status-model" :title="'Модель: ' + currentModelLabel">· {{ currentModelLabel }}</span>
            <span v-if="lastTurnLabel" class="status-model" title="Расход последнего ответа (вход включает кэш)">· {{ lastTurnLabel }}</span>
          </div>
        </div>
      </header>

      <aside v-if="connectionNeedsAttention" class="connection-notice" aria-label="Подключение Claude">
        <span>{{ assistant?.mode === 'subscription' ? 'Войдите в Claude Code, чтобы пользоваться подпиской.' : 'Добавьте ключ, чтобы отправлять запросы через Claude API.' }}</span>
        <button type="button" aria-haspopup="dialog" @click="openConnectionSettings">Открыть настройки</button>
      </aside>

      <div v-if="error" class="workspace-error" role="alert">
        <span>{{ error }}</span>
        <button v-if="!assistant" type="button" @click="loadWorkspace">Повторить</button>
        <button v-else type="button" aria-label="Закрыть уведомление" @click="error = ''">×</button>
      </div>

      <button
        v-if="!followLatest && activeOutgoing"
        type="button"
        class="jump-latest"
        @click="scrollToLatest(true)"
      >↓ К новому тексту</button>
      <div ref="thread" class="thread" tabindex="0" aria-label="История чата" :aria-busy="detailLoading" @scroll.passive="onThreadScroll" @click="onThreadClick">
        <div v-if="detailLoading && !messages.length" class="thread-loading" role="status">
          <span class="loading-symbol" aria-hidden="true"></span>
          Загружаем чат…
        </div>
        <div v-else-if="!messages.length && !activeOutgoing && !activeProjectRun?.steps.length" class="welcome">
          <span class="brand-mark welcome-mark"><BrandMark :size="56" /></span>
          <h2>С чего начнём?</h2>
          <p>{{ activeId ? 'Отправьте сообщение или начните с одного из вариантов.' : 'Создайте чат или выберите задачу.' }}</p>
          <div class="prompt-list">
            <button v-for="prompt in prompts" :key="prompt.label" type="button" :disabled="createBusy" @click="usePrompt(prompt.text)">
              {{ prompt.label }} <span aria-hidden="true">↗</span>
            </button>
          </div>
        </div>
        <div v-else class="message-stack">
          <article v-for="message in messages" :key="message.id" class="message" :class="{ 'message-user': message.role === 'user' }">
            <div class="message-heading">
              <span class="message-mark" aria-hidden="true">{{ message.role === 'user' ? 'В' : 'C' }}</span>
              <strong>{{ message.role === 'user' ? 'Вы' : 'Claude' }}</strong>
              <button
                v-if="message.role === 'assistant'"
                class="copy-message"
                type="button"
                @click="copyMessage(message)"
              >{{ copyLabel === message.id ? 'Скопировано' : 'Скопировать' }}</button>
            </div>
            <div v-if="message.role === 'assistant'" class="message-content markdown" v-html="markdown(message.content)"></div>
            <div v-else-if="message.content" class="message-content">{{ message.content }}</div>
            <AttachmentList
              v-if="message.attachments?.length"
              :files="message.attachments"
              :cloud="cloudAllowed"
              @cloud-save="file => openCloud({ kind: 'save', attachmentId: file.id, name: file.name })"
            />
          </article>
          <article v-if="activeOutgoing && showOutgoingUser" class="message message-user">
            <div class="message-heading"><span class="message-mark" aria-hidden="true">В</span><strong>Вы</strong></div>
            <div v-if="activeOutgoing.content" class="message-content">{{ activeOutgoing.content }}</div>
            <AttachmentList v-if="activeOutgoing.files.length" :files="activeOutgoing.files" />
          </article>
          <section v-if="activeProjectRun && (activeProjectRun.steps.length || activeProjectRun.approvals.length)" class="project-activity" aria-label="Действия Claude">
            <h2>Действия Claude</h2>
            <details v-if="activeProjectRun.steps.length > 1" class="project-steps-history">
              <summary>Предыдущие действия ({{ activeProjectRun.steps.length - 1 }})</summary>
              <ol class="project-steps">
                <li v-for="(step, index) in activeProjectRun.steps.slice(0, -1)" :key="index">
                  <strong>{{ projectToolLabels[step.tool] || step.tool }}</strong>
                  <code v-if="step.detail">{{ step.detail }}</code>
                </li>
              </ol>
            </details>
            <ol v-if="activeProjectRun.steps.length" class="project-steps project-steps-last" :start="activeProjectRun.steps.length">
              <li v-for="step in activeProjectRun.steps.slice(-1)" :key="activeProjectRun.steps.length">
                <strong>{{ projectToolLabels[step.tool] || step.tool }}</strong>
                <code v-if="step.detail">{{ step.detail }}</code>
              </li>
            </ol>
            <div v-for="approval in activeProjectRun.approvals" :key="approval.id" class="project-approval" role="group" :aria-label="approvalTitle(approval)">
              <strong>{{ approvalTitle(approval) }}</strong>
              <pre v-if="approval.action === 'shell' || approval.action === 'connector'" class="project-approval-command"><code>{{ approval.description }}</code></pre>
              <p v-else :style="approval.action === 'folder' ? { whiteSpace: 'pre-line' } : undefined">{{ approval.description }}</p>
              <p v-if="approval.error" class="project-approval-error" role="alert">{{ approval.error }}</p>
              <div class="project-approval-actions">
                <button class="button connection-refresh" type="button" :disabled="approval.busy" @click="respondToApproval(approval, false)">Отклонить</button>
                <button class="button primary" type="button" :disabled="approval.busy" @click="respondToApproval(approval, true)">{{ approval.canAlways ? 'Разрешить один раз' : 'Разрешить' }}</button>
                <button v-if="approval.canTrust" class="button project-approval-trust" type="button" :disabled="approval.busy" title="Остальные команды этого ответа выполнятся без вопросов" @click="respondToApproval(approval, true, 'turn')">Разрешить всё до конца ответа</button>
                <button v-if="approval.canAlways" class="button project-approval-trust" type="button" :disabled="approval.busy" title="Этот инструмент коннектора больше не будет спрашивать подтверждение. Сбросить: /connectors reset" @click="respondToApproval(approval, true, 'always')">Разрешать всегда</button>
              </div>
            </div>
          </section>
          <article v-if="activeOutgoing" class="message">
            <div class="message-heading"><span class="message-mark" aria-hidden="true">C</span><strong>Claude</strong></div>
            <div v-if="activeOutgoing.answer" class="message-content markdown" v-html="markdown(activeOutgoing.answer)"></div>
            <p v-else class="reply-progress" role="status">
              <span class="loading-symbol" aria-hidden="true"></span>
              {{ activeProjectRun?.approvals.length ? 'Ожидает подтверждения' : 'Готовит ответ…' }}
            </p>
            <AttachmentList v-if="activeOutgoing.shared.length" :files="activeOutgoing.shared" />
          </article>
        </div>
      </div>

      <div v-if="activeId" class="composer-container">
        <div v-if="commandNotice" class="command-notice" role="status">
          <pre>{{ commandNotice }}</pre>
          <button type="button" class="pending-remove" aria-label="Закрыть" @click="commandNotice = ''">×</button>
        </div>
        <ul v-if="slashSuggestions.length" class="slash-suggestions" role="listbox" aria-label="Команды">
          <li
            v-for="(item, index) in slashSuggestions"
            :key="item.name"
            role="option"
            :aria-selected="index === slashIndex"
            :class="{ active: index === slashIndex }"
            @mousedown.prevent="pickSuggestion(item)"
          >
            <strong>/{{ item.name }}</strong> <span>{{ item.hint }}</span>
          </li>
        </ul>
        <form class="composer" @submit.prevent="sendMessage">
          <ul v-if="pendingFiles.length" class="pending-files" aria-label="Приложенные файлы">
            <li v-for="file in pendingFiles" :key="file.key" class="pending-file" :class="'pending-' + file.status">
              <img v-if="file.preview" :src="file.preview" alt="">
              <span v-else class="pending-icon" aria-hidden="true">📄</span>
              <span class="pending-meta">
                <span class="pending-name" :title="file.name">{{ file.name }}</span>
                <span class="pending-state">{{ pendingLabel(file) }}</span>
              </span>
              <button type="button" class="pending-remove" :aria-label="'Убрать ' + file.name" :disabled="Boolean(outgoing)" @click="removePending(file)">×</button>
            </li>
          </ul>
          <label for="composer-input" class="sr-only">Сообщение для Claude</label>
          <textarea
            id="composer-input"
            ref="composer"
            v-model="draft"
            rows="2"
            :maxlength="messageLimit"
            placeholder="Сообщение для Claude…"
            :aria-describedby="waitingApprovalChat ? 'project-note' : 'composer-help project-note'"
            @keydown="onComposerKey"
            @paste="onComposerPaste"
          ></textarea>
          <div class="composer-toolbar">
            <input ref="fileInput" class="sr-only" type="file" multiple tabindex="-1" aria-hidden="true" @change="onFilePick">
            <button
              type="button"
              class="attach-button"
              title="Приложить файлы. Скриншот можно вставить Ctrl+V, файлы — перетащить в окно"
              aria-label="Приложить файлы"
              :disabled="Boolean(outgoing) || pendingFiles.length >= filesPerMessage"
              @click="fileInput?.click()"
            >📎</button>
            <button
              v-if="cloudAllowed"
              type="button"
              class="attach-button"
              title="Приложить файл из облачного диска"
              aria-label="Приложить файл из облака"
              :disabled="Boolean(outgoing) || pendingFiles.length >= filesPerMessage"
              @click="openCloud({ kind: 'attach' })"
            >☁</button>
            <div class="composer-selects">
              <template v-if="projectAvailable">
                <label for="project-mode" class="sr-only">Режим работы Claude</label>
                <select
                  id="project-mode"
                  v-model="projectMode"
                  class="chip-select"
                  :class="'mode-' + (projectMode || 'chat')"
                  :disabled="Boolean(outgoing)"
                  :title="projectNote || 'Режим работы Claude'"
                  @change="rememberChatSettings"
                >
                  <option v-for="option in visibleModes" :key="option.value" :value="option.value">{{ option.label }}</option>
                </select>
              </template>
              <label for="model-choice" class="sr-only">Модель Claude</label>
              <select id="model-choice" v-model="selectedModel" class="chip-select" :disabled="Boolean(outgoing)" :title="modelHint" @change="rememberChatSettings">
                <option v-for="option in visibleBaseModels" :key="option.value" :value="option.value">{{ option.label }}</option>
                <optgroup v-if="providerModelOptions.length" :label="'Сервис ' + (assistant?.provider ?? '')">
                  <option v-for="option in providerModelOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
                </optgroup>
              </select>
              <label for="effort-choice" class="sr-only">Уровень вовлечённости</label>
              <select id="effort-choice" v-model="selectedEffort" class="chip-select" :disabled="Boolean(outgoing)" title="Сколько Claude думает перед ответом" @change="rememberChatSettings">
                <option v-for="option in visibleEfforts" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </div>
            <button
              v-if="outgoing && outgoing.chatId === activeId && !outgoing.background"
              class="button background-button"
              type="button"
              :disabled="backgroundBusy || stopBusy"
              title="Ответ доработает на сервере, даже если закрыть вкладку или выключить компьютер"
              @click="sendToBackground"
            >
              <span aria-hidden="true">⇩</span> {{ backgroundBusy ? 'Переводим…' : 'В фон' }}
            </button>
            <button v-if="outgoing && outgoing.chatId === activeId" class="button stop-button" type="button" :disabled="stopBusy" @click="stopReply">
              <span aria-hidden="true">■</span> {{ stopBusy ? 'Останавливаем…' : 'Стоп' }}
            </button>
            <button v-else class="button send-button" type="submit" :disabled="!canSend" title="Отправить (Enter)">Отправить <span aria-hidden="true">↑</span></button>
          </div>
        </form>
        <div class="composer-hint">
          <button v-if="waitingApprovalChat" type="button" class="project-return" @click="selectChat(waitingApprovalChat)">Перейти к подтверждению</button>
          <span v-else-if="outgoing?.background && outgoing.chatId === activeId" id="composer-help" class="background-note" role="status">
            ⇩ Ответ идёт в фоне на сервере: можно закрыть вкладку или перезагрузить компьютер. Когда вернётесь, откройте этот чат — результат будет здесь.
          </span>
          <span v-else id="composer-help">{{ outgoing ? 'Claude отвечает… Если нужно закрыть браузер — нажмите «В фон».' : uploading ? 'Загружаем файлы…' : 'Enter — отправить · Shift+Enter — новая строка · Ctrl+V — скриншот · / — команды' }}</span>
          <span v-if="projectNote" id="project-note" :class="{ 'project-note-danger': projectMode === 'auto-full' }">{{ projectNote }}</span>
          <span v-if="serverBusyNote" class="server-busy-note" role="status">{{ serverBusyNote }}</span>
          <span
            v-if="draft.length > messageLimit * 0.75"
            class="char-counter"
            :class="{ 'char-counter-full': draft.length >= messageLimit }"
            aria-live="polite"
          >{{ draft.length.toLocaleString('ru-RU') }} / {{ messageLimit.toLocaleString('ru-RU') }}</span>
          <span v-if="dailyLimitNote" class="char-counter">{{ dailyLimitNote }}</span>
        </div>
      </div>
    </main>

    <dialog
      ref="renameDialog"
      class="connection-dialog rename-dialog"
      aria-labelledby="rename-title"
      @close="clearRenameForm"
      @cancel="cancelRenameChat"
      @keydown.esc.stop
    >
      <header class="connection-header">
        <h2 id="rename-title">Переименовать чат</h2>
      </header>
      <form class="connection-form" :aria-busy="renameBusy" @submit.prevent="saveChatTitle">
        <div class="rename-field">
          <label for="rename-input">Название</label>
          <input
            id="rename-input"
            ref="renameInput"
            v-model="renameDraft"
            type="text"
            maxlength="512"
            autocomplete="off"
            autofocus
            aria-describedby="rename-help"
            :disabled="renameBusy"
            @input="renameError = ''"
          >
          <p id="rename-help" class="connection-copy">До 120 символов.</p>
        </div>
        <p v-if="renameError" class="connection-error" role="alert">{{ renameError }}</p>
        <div class="connection-actions">
          <button class="button connection-refresh" type="button" :disabled="renameBusy" @click="renameDialog?.close()">Отмена</button>
          <button class="button primary" type="submit" :disabled="renameBusy">{{ renameBusy ? 'Сохраняем…' : 'Сохранить' }}</button>
        </div>
      </form>
    </dialog>

    <dialog
      ref="nameDialog"
      class="connection-dialog rename-dialog"
      aria-labelledby="name-title"
      @close="clearNameDialog"
      @cancel="cancelNameDialog"
      @keydown.esc.stop
    >
      <header class="connection-header">
        <h2 id="name-title">{{ nameState?.kind === 'group-rename' ? 'Переименовать группу' : 'Новая группа' }}</h2>
      </header>
      <form class="connection-form" :aria-busy="nameBusy" @submit.prevent="saveName">
        <div class="rename-field">
          <label for="name-input">Название группы</label>
          <input
            id="name-input"
            ref="nameInput"
            v-model="nameDraft"
            type="text"
            maxlength="200"
            autocomplete="off"
            :disabled="nameBusy"
            @input="nameError = ''"
          >
          <p class="connection-copy">
            До 60 символов.<template v-if="nameState?.kind === 'group-create' && nameState.id"> Чат сразу будет перенесён в эту группу.</template>
          </p>
        </div>
        <p v-if="nameError" class="connection-error" role="alert">{{ nameError }}</p>
        <div class="connection-actions">
          <button class="button connection-refresh" type="button" :disabled="nameBusy" @click="nameDialog?.close()">Отмена</button>
          <button class="button primary" type="submit" :disabled="nameBusy">{{ nameBusy ? 'Сохраняем…' : nameState?.kind === 'group-rename' ? 'Сохранить' : 'Создать' }}</button>
        </div>
      </form>
    </dialog>

    <dialog
      ref="cloudDialog"
      class="connection-dialog cloud-dialog"
      aria-labelledby="cloud-dialog-title"
      @keydown.esc.stop
    >
      <header class="connection-header">
        <h2 id="cloud-dialog-title">
          {{ cloudPurpose.kind === 'attach' ? 'Файл из облака' : cloudPurpose.kind === 'save' ? 'Сохранить «' + cloudPurpose.name + '» в облако' : 'Резервная копия базы' }}
        </h2>
        <button type="button" class="connection-close" aria-label="Закрыть" @click="cloudDialog?.close()">×</button>
      </header>
      <div class="connection-form">
        <div class="cloud-toolbar">
          <select v-model="cloudRemote" class="chip-select" aria-label="Диск" :disabled="cloudBusy" @change="browseCloud('', true)">
            <option v-for="remote in cloud?.remotes ?? []" :key="remote.name" :value="remote.name">☁ {{ remote.name }}</option>
          </select>
          <nav class="cloud-crumbs" aria-label="Путь">
            <button type="button" :disabled="cloudBusy" @click="browseCloud('')">/</button>
            <template v-for="crumb in cloudCrumbs" :key="crumb.path">
              <span aria-hidden="true">›</span>
              <button type="button" :disabled="cloudBusy" @click="browseCloud(crumb.path)">{{ crumb.name }}</button>
            </template>
          </nav>
          <small v-if="cloudAboutInfo?.free != null" class="cloud-free">свободно {{ cloudBytes(cloudAboutInfo.free) }} из {{ cloudBytes(cloudAboutInfo.total) }}</small>
        </div>
        <ul class="cloud-entries" :aria-busy="cloudBusy">
          <li v-if="cloudBusy && !cloudEntries.length" class="connection-copy">Загружаем…</li>
          <li v-else-if="!cloudEntries.length" class="connection-copy">Папка пуста.</li>
          <li v-for="entry in cloudEntries" :key="entry.path">
            <button
              type="button"
              class="cloud-entry"
              :disabled="cloudBusy || (!entry.dir && cloudPurpose.kind !== 'attach')"
              :title="entry.dir ? 'Открыть папку' : cloudPurpose.kind === 'attach' ? 'Приложить к сообщению' : ''"
              @click="pickCloudEntry(entry)"
            >
              <span aria-hidden="true">{{ entry.dir ? '📁' : '📄' }}</span>
              <span class="cloud-entry-name">{{ entry.name }}</span>
              <small>{{ entry.dir ? '' : cloudBytes(entry.size) }}</small>
            </button>
          </li>
        </ul>
        <p v-if="cloudError" class="connection-error" role="alert">{{ cloudError }}</p>
        <p v-if="cloudDone" class="connection-success" role="status">{{ cloudDone }}</p>
        <div class="connection-actions">
          <button class="button connection-refresh" type="button" @click="cloudDialog?.close()">Закрыть</button>
          <button v-if="cloudPurpose.kind !== 'attach'" class="button primary" type="button" :disabled="cloudBusy" @click="cloudHere">
            {{ cloudBusy ? 'Сохраняем…' : cloudPurpose.kind === 'save' ? 'Сохранить в эту папку' : 'Сделать копию в эту папку' }}
          </button>
        </div>
      </div>
    </dialog>

    <dialog
      ref="agentDialog"
      class="connection-dialog agent-dialog"
      aria-labelledby="agent-title"
      @cancel="agentBusy && $event.preventDefault()"
      @keydown.esc.stop
    >
      <header class="connection-header">
        <h2 id="agent-title">{{ agentEditId ? 'Агент: ' + agentForm.name : 'Новый агент' }}</h2>
        <button type="button" class="connection-close" aria-label="Закрыть" :disabled="agentBusy" @click="agentDialog?.close()">×</button>
      </header>
      <form class="connection-form agent-form" :aria-busy="agentBusy" @submit.prevent="saveAgent">
        <div class="agent-form-row">
          <label class="agent-field agent-field-icon">
            Значок
            <select v-model="agentForm.icon" class="chip-select">
              <option v-for="icon in agentIcons" :key="icon" :value="icon">{{ icon }}</option>
            </select>
          </label>
          <label class="agent-field agent-field-grow">
            Имя
            <input v-model="agentForm.name" type="text" maxlength="60" required placeholder="Например: Переводчик" autocomplete="off">
          </label>
        </div>
        <label class="agent-field">
          Описание <small>необязательно, видно при наведении</small>
          <input v-model="agentForm.description" type="text" maxlength="200" autocomplete="off">
        </label>
        <label class="agent-field">
          Инструкция <small>кто он, что делает, как отвечает · {{ agentForm.instructions.length }} / 8000</small>
          <textarea v-model="agentForm.instructions" rows="8" maxlength="8000" required placeholder="Ты помощник по … Отвечай кратко, по пунктам. Всегда …" />
        </label>
        <div class="agent-form-row">
          <label class="agent-field">
            Режим
            <select v-model="agentForm.mode" class="chip-select">
              <option v-for="option in visibleModes" :key="option.value || 'chat'" :value="option.value || 'chat'">{{ option.label }}</option>
            </select>
          </label>
          <label class="agent-field">
            Модель
            <select v-model="agentForm.model" class="chip-select">
              <option v-for="option in visibleModels" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
          <label class="agent-field">
            Глубина
            <select v-model="agentForm.effort" class="chip-select">
              <option v-for="option in visibleEfforts" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
        </div>
        <p v-if="agentForm.mode === 'auto-full'" class="connection-error">AUTO (полный): агент будет выполнять команды от root без подтверждений.</p>
        <p v-else-if="agentForm.mode === 'server' || agentForm.mode === 'auto'" class="connection-copy">Режим с доступом к серверу: команды от root, доступ монопольный.</p>
        <p class="connection-copy">Агент запускается отдельным чатом. Инструкция дополняет правила панели, но не отменяет режимы доступа и подтверждения.</p>
        <p v-if="agentError" class="connection-error" role="alert">{{ agentError }}</p>
        <div class="connection-actions">
          <button class="button connection-refresh" type="button" :disabled="agentBusy" @click="agentDialog?.close()">Отмена</button>
          <button class="button primary" type="submit" :disabled="agentBusy || !agentForm.name.trim() || !agentForm.instructions.trim()">
            {{ agentBusy ? 'Сохраняем…' : 'Сохранить' }}
          </button>
        </div>
      </form>
    </dialog>

    <dialog
      ref="confirmDialog"
      class="connection-dialog rename-dialog"
      aria-labelledby="confirm-title"
      @close="confirmState = null"
      @cancel="cancelConfirm"
      @keydown.esc.stop
    >
      <header class="connection-header">
        <h2 id="confirm-title">{{ confirmState?.title }}</h2>
      </header>
      <div class="connection-form">
        <p class="connection-copy">{{ confirmState?.text }}</p>
        <p v-if="confirmError" class="connection-error" role="alert">{{ confirmError }}</p>
        <div class="connection-actions">
          <button class="button connection-refresh" type="button" :disabled="confirmBusy" @click="confirmDialog?.close()">Отмена</button>
          <button class="button danger-button" type="button" :disabled="confirmBusy" @click="runConfirm">{{ confirmBusy ? 'Выполняем…' : confirmState?.confirmLabel }}</button>
        </div>
      </div>
    </dialog>

    <dialog
      ref="browserDialog"
      class="connection-dialog browser-dialog"
      :class="{ 'browser-dialog-max': browserSize === 'max' }"
      aria-labelledby="browser-dialog-title"
      @cancel.prevent="closeBrowserWindow"
    >
      <div ref="browserShell" class="browser-shell">
        <header class="browser-bar">
          <h2 id="browser-dialog-title" class="browser-title"><span aria-hidden="true">🌐</span> Браузер сервера</h2>
          <span class="browser-note" title="Трафик идёт с IP сервера. «Скрыть» не останавливает браузер: агент продолжает работать.">IP сервера · «Скрыть» не останавливает</span>
          <div class="browser-tools">
            <button
              class="browser-tool"
              type="button"
              :aria-pressed="browserSize === 'max'"
              :title="browserSize === 'max' ? 'Вернуть обычный размер окна' : 'Развернуть на всю вкладку'"
              @click="toggleBrowserSize"
            ><span aria-hidden="true">{{ browserSize === 'max' ? '⤡' : '⤢' }}</span><span class="browser-tool-label">{{ browserSize === 'max' ? 'Свернуть' : 'Развернуть' }}</span></button>
            <button
              class="browser-tool"
              type="button"
              :aria-pressed="browserFullscreen"
              :title="browserFullscreen ? 'Выйти из полноэкранного режима (Esc)' : 'Во весь экран монитора'"
              @click="toggleBrowserFullscreen"
            ><span aria-hidden="true">⛶</span><span class="browser-tool-label">{{ browserFullscreen ? 'Выйти из полного экрана' : 'Весь экран' }}</span></button>
            <button
              class="browser-tool"
              type="button"
              :disabled="!browserUrl"
              title="Открыть в отдельной вкладке"
              @click="openBrowserTab"
            ><span aria-hidden="true">↗</span><span class="browser-tool-label">Вкладка</span></button>
            <button
              class="browser-tool"
              type="button"
              :disabled="browserDiagBusy"
              :aria-pressed="browserChecks.length > 0"
              title="Проверить Docker, образ, сеть и порты браузера"
              @click="toggleBrowserDiag"
            ><span aria-hidden="true">🩺</span><span class="browser-tool-label">Диагностика</span></button>
            <button
              class="browser-tool"
              type="button"
              :disabled="browserPagesBusy"
              :aria-pressed="browserPagesOpen"
              title="Стартовые страницы браузера"
              @click="toggleBrowserPages"
            ><span aria-hidden="true">🏠</span><span class="browser-tool-label">Стартовые</span></button>
            <button
              class="browser-tool browser-tool-danger"
              type="button"
              :disabled="browserBusy"
              title="Очистить профиль: сбросить все входы на сайты"
              @click="resetBrowserProfileWindow"
            ><span aria-hidden="true">⟲</span><span class="browser-tool-label">Очистить профиль</span></button>
            <button
              class="browser-tool browser-tool-danger"
              type="button"
              :disabled="browserBusy"
              title="Остановить браузер на сервере (вкладки закроются, логины сохранятся)"
              @click="stopBrowserWindow"
            ><span aria-hidden="true">■</span><span class="browser-tool-label">Остановить</span></button>
            <button
              class="browser-tool browser-tool-close"
              type="button"
              aria-label="Скрыть окно"
              title="Скрыть окно (браузер продолжит работать)"
              @click="closeBrowserWindow"
            ><span aria-hidden="true">×</span></button>
          </div>
        </header>
        <p v-if="browserBusy && !browserUrl" class="browser-status">Запускаем браузер…</p>
        <p v-if="browserError" class="connection-error browser-status" role="alert">{{ browserError }}</p>
        <p v-if="browserWarning" class="browser-status browser-warning" role="status">⚠ {{ browserWarning }}</p>
        <div v-if="browserPagesOpen" class="browser-diag">
          <label class="browser-status" for="browser-start-pages">Стартовые страницы: по одному адресу в строке, до 10. Пусто — новая вкладка.</label>
          <textarea id="browser-start-pages" v-model="browserPagesText" class="browser-pages" rows="3" spellcheck="false" placeholder="https://example.com/"></textarea>
          <p v-if="browserPagesNote" class="browser-status" role="status">{{ browserPagesNote }}</p>
          <div class="browser-diag-actions">
            <button type="button" class="button connection-refresh" :disabled="browserPagesBusy" @click="saveBrowserPages">Сохранить</button>
            <button type="button" class="button connection-refresh" @click="browserPagesOpen = false">Закрыть</button>
          </div>
        </div>
        <div v-if="browserChecks.length || browserDiagBusy || (browserError && !browserBusy)" class="browser-diag">
          <p v-if="browserDiagBusy" class="browser-status">Проверяем…</p>
          <ul v-if="browserChecks.length" class="browser-checks">
            <li v-for="check in browserChecks" :key="check.id" :class="{ bad: !check.ok }">
              <span aria-hidden="true">{{ check.ok ? '✓' : '✗' }}</span> {{ check.text }}
            </li>
          </ul>
          <div class="browser-diag-actions">
            <button v-if="!browserUrl" type="button" class="button connection-refresh" :disabled="browserBusy" @click="openBrowserWindow">Повторить запуск</button>
            <button type="button" class="button connection-refresh" :disabled="browserDiagBusy" @click="loadBrowserDiag">Проверить снова</button>
          </div>
        </div>
        <iframe
          v-if="browserUrl"
          class="browser-frame"
          :src="browserUrl"
          title="Браузер на сервере"
          allow="clipboard-read; clipboard-write; autoplay; fullscreen"
          referrerpolicy="no-referrer"
        ></iframe>
      </div>
    </dialog>


    <dialog
      ref="connectionDialog"
      class="connection-dialog settings-dialog"
      aria-labelledby="connection-title"
      @close="clearConnectionForm"
      @cancel="cancelConnectionSettings"
      @keydown.esc.stop
    >
      <header class="connection-header">
        <h2 id="connection-title">Настройки</h2>
        <button
          type="button"
          class="connection-close"
          aria-label="Закрыть настройки"
          :disabled="connectionBusy === 'save'"
          @click="connectionDialog?.close()"
        >×</button>
      </header>
      <div class="settings-tabs" role="tablist" aria-label="Разделы настроек">
        <button
          v-for="tab in settingsTabs"
          :id="'settings-tab-' + tab.key"
          :key="tab.key"
          type="button"
          role="tab"
          class="settings-tab"
          :class="{ 'settings-tab-active': settingsTab === tab.key }"
          :aria-selected="settingsTab === tab.key"
          :aria-controls="'settings-panel-' + tab.key"
          @click="settingsTab = tab.key"
        >
          {{ tab.label }}
          <span v-if="tab.key === 'usage' && headerLimit" class="settings-tab-badge" :class="severityClass(headerLimit.severity)">{{ formatPercent(headerLimit.percent) }}</span>
        </button>
      </div>
      <form
        v-show="settingsTab === 'connection'"
        id="settings-panel-connection"
        role="tabpanel"
        aria-labelledby="settings-tab-connection"
        class="connection-form"
        :aria-busy="Boolean(connectionBusy)"
        @submit.prevent="saveConnection"
      >
        <p v-if="!connection && connectionBusy === 'load'" class="connection-copy" role="status">Проверяем подключение…</p>
        <p v-if="connection?.mode === 'demo'" class="connection-copy">В деморежиме Claude отвечает без подключения к аккаунту или API.</p>
        <template v-else-if="connection">
          <fieldset class="connection-modes" :disabled="Boolean(connectionBusy) || terminalRunning">
            <legend>Способ подключения</legend>
            <label class="connection-option" :class="{ 'connection-option-active': connectionMode === 'subscription' }">
              <input v-model="connectionMode" name="connection-mode" type="radio" value="subscription" @change="apiKey = ''">
              <span>
                <strong>Личная подписка</strong>
                <small class="connection-option-status">
                  {{ connection.subscriptionReady ? 'Вход подтверждён' : 'Нужен вход в Claude Code' }}
                </small>
              </span>
            </label>
            <label class="connection-option" :class="{ 'connection-option-active': connectionMode === 'claude' }">
              <input v-model="connectionMode" name="connection-mode" type="radio" value="claude">
              <span>
                <strong>Claude API</strong>
                <small class="connection-option-status">
                  {{ connection.apiKeyConfigured ? 'Ключ сохранён' : 'Нужен API-ключ' }}
                </small>
              </span>
            </label>
          </fieldset>

          <div v-if="connectionMode === 'subscription'" class="connection-help">
            <template v-if="terminalRunning">
              <div class="terminal-heading">
                <strong>Терминал Claude Code</strong>
                <button class="button connection-refresh" type="button" @click="closeClaudeTerminal">Закрыть терминал</button>
              </div>
              <pre ref="terminalScreen" class="terminal-screen" tabindex="0" aria-label="Вывод Claude Code">{{ terminalText }}</pre>
              <a v-if="authLink" class="terminal-auth-link" :href="authLink" target="_blank" rel="noopener noreferrer">Открыть страницу Anthropic ↗</a>
              <p v-if="terminalId" class="connection-copy">Завершите вход на странице Anthropic. Если Claude Code попросит вставить ответ, отправьте его в терминал ниже.</p>
              <div v-if="terminalId" class="terminal-entry">
                <label for="claude-terminal-input">Ввод в терминал</label>
                <div>
                  <input
                    id="claude-terminal-input"
                    ref="terminalInput"
                    type="password"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    maxlength="1000"
                    :disabled="terminalInputBusy"
                    @keydown.enter.prevent.stop="sendTerminalInput"
                  >
                  <button class="button connection-refresh" type="button" :disabled="terminalInputBusy" @click="sendTerminalInput">Отправить</button>
                </div>
              </div>
            </template>
            <template v-else-if="confirmAccountSwitch">
              <p class="connection-copy">Claude Code выйдет из текущего аккаунта. Затем можно войти в другой аккаунт.</p>
              <div class="terminal-actions">
                <button class="button connection-refresh" type="button" @click="confirmAccountSwitch = false">Отмена</button>
                <button class="button primary" type="button" :disabled="Boolean(connectionBusy)" @click="startClaudeTerminal('switch')">Выйти и продолжить</button>
              </div>
            </template>
            <div v-else class="terminal-actions">
              <button
                v-if="connection.subscriptionReady"
                class="button connection-refresh"
                type="button"
                :disabled="Boolean(connectionBusy)"
                @click="confirmAccountSwitch = true"
              >Войти заново или сменить аккаунт</button>
              <button
                v-else
                class="button connection-refresh"
                type="button"
                :disabled="Boolean(connectionBusy)"
                @click="startClaudeTerminal('login')"
              >Войти в Claude Code</button>
            </div>
          </div>
          <div v-else class="connection-key">
            <label for="anthropic-key">{{ connection.apiKeyConfigured ? 'Новый API-ключ' : providerDraft ? 'Ключ сервиса' : 'API-ключ Anthropic' }}</label>
            <input
              id="anthropic-key"
              v-model="apiKey"
              type="password"
              name="anthropic-key"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              maxlength="512"
              aria-describedby="connection-api-note"
              :disabled="Boolean(connectionBusy)"
              :placeholder="connection.apiKeyConfigured ? 'Введите ключ, чтобы заменить сохранённый' : 'Вставьте ключ из Anthropic Console'"
            >
            <p id="connection-api-note" class="connection-copy">{{ providerDraft ? 'Запросы оплачиваются по тарифам сервиса.' : 'Запросы через API оплачиваются отдельно по тарифам Anthropic Console.' }}</p>
            <ProviderSettings
              v-model="providerDraft"
              :disabled="Boolean(connectionBusy)"
              :key-saved="connection.apiKeyConfigured"
              :saved="connection.provider"
              @expired="expireSession(new RequestError(401))"
            />
          </div>
        </template>
        <p v-if="connectionError" class="connection-error" role="alert">{{ connectionError }}</p>
        <p v-if="connectionFeedback" class="connection-copy" role="status">{{ connectionFeedback }}</p>
        <div v-if="connection?.mode !== 'demo'" class="connection-actions">
          <button class="button connection-refresh" type="button" :disabled="Boolean(connectionBusy) || terminalRunning" @click="refreshConnection">
            Обновить статус
          </button>
          <button
            v-if="connection && (connectionMode !== connection.mode || apiKey.trim() || providerChanged || connectionBusy === 'save')"
            class="button primary"
            type="submit"
            :disabled="!canSaveConnection"
          >
            {{ connectionBusy === 'save' ? 'Сохраняем…' : 'Сохранить' }}
          </button>
        </div>
      </form>

      <section v-show="settingsTab === 'usage'" id="settings-panel-usage" role="tabpanel" class="system-info" aria-labelledby="usage-title" :aria-busy="usageBusy">
        <div class="system-heading">
          <h3 id="usage-title">Использование</h3>
          <button class="button connection-refresh" type="button" :disabled="usageBusy" @click="refreshUsageFresh">
            {{ usageBusy ? 'Обновляем…' : 'Обновить' }}
          </button>
        </div>
        <p v-if="usageError" class="connection-error" role="alert">{{ usageError }}</p>
        <p v-else-if="!usageReport" class="connection-copy" role="status">Получаем данные…</p>
        <template v-if="usageReport">
          <template v-if="usageReport.limits.available">
            <p class="connection-copy">
              Лимиты подписки{{ usageReport.limits.plan ? ' ' + usageReport.limits.plan.charAt(0).toUpperCase() + usageReport.limits.plan.slice(1) : '' }}, данные Claude (как <code>/usage</code> в Claude Code).
            </p>
            <p v-if="usageReport.limits.blockedUntil" class="connection-error" role="alert">
              Лимит исчерпан. Снова можно будет писать {{ formatReset(usageReport.limits.blockedUntil) }}.
            </p>
            <div v-for="item in usageReport.limits.windows" :key="item.key" class="meter-row">
              <div class="meter-label">
                <span>{{ item.label }} · <strong>{{ formatPercent(item.percent) }}</strong></span>
                <span v-if="item.resetsAt">сброс {{ formatReset(item.resetsAt) }}</span>
              </div>
              <div class="meter" :class="severityClass(item.severity)">
                <span :style="{ width: item.percent + '%' }"></span>
              </div>
            </div>
            <p v-if="usageReport.limits.extra?.enabled" class="connection-copy">
              Доп. использование: {{ formatUsd((usageReport.limits.extra.usedCents ?? 0) / 100) }}<template v-if="usageReport.limits.extra.limitCents !== null"> из {{ formatUsd(usageReport.limits.extra.limitCents / 100) }}</template> за месяц.
            </p>
          </template>
          <p v-else-if="usageReport.mode === 'claude'" class="connection-copy">
            Подключение через API-ключ: у него нет процентных лимитов, как у подписки. Ниже расход, посчитанный панелью; баланс и лимиты запросов — в Anthropic Console.
          </p>
          <p v-else-if="usageReport.mode !== 'demo'" class="connection-copy">Лимиты подписки сейчас недоступны.</p>
          <p v-if="usageReport.limits.error" class="connection-copy">{{ usageReport.limits.error }}</p>

          <h4 class="usage-subtitle">Расход через эту панель</h4>
          <div class="usage-table-wrap">
            <table class="usage-table">
              <thead><tr><th></th><th>Ответов</th><th title="Вход вместе с кэшем">Вход</th><th>Выход</th><th :title="usageReport.mode === 'subscription' ? 'Сколько стоило бы по ценам API. По подписке отдельно не списывается' : 'Оценка стоимости по ценам API'">≈ Стоимость</th></tr></thead>
              <tbody>
                <tr v-for="row in usagePeriods" :key="row.label">
                  <th>{{ row.label }}</th>
                  <td>{{ row.value.turns }}</td>
                  <td>{{ formatTokens(row.value.inputTokens + row.value.cacheReadTokens + row.value.cacheWriteTokens) }}</td>
                  <td>{{ formatTokens(row.value.outputTokens) }}</td>
                  <td>{{ formatUsd(row.value.costUsd) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="usageReport.mode === 'subscription'" class="connection-copy">
            Стоимость — оценка по ценам API, по подписке она не списывается. Учёт начат с этой версии панели.
          </p>

          <template v-if="usageReport.days.length">
            <h4 class="usage-subtitle">Токены по дням, 14 дней</h4>
            <div class="usage-days" role="img" :aria-label="'Расход токенов по дням за 14 дней'">
              <div v-for="day in usageReport.days" :key="day.day" class="usage-day" :title="day.day + ': ' + formatTokens(day.tokens) + ' токенов, ≈ ' + formatUsd(day.costUsd)">
                <span :style="{ height: Math.max(3, Math.round(day.tokens / usageDayMax * 100)) + '%' }"></span>
                <small>{{ day.day.slice(8) }}</small>
              </div>
            </div>
          </template>

          <template v-if="usageReport.models.length">
            <h4 class="usage-subtitle">По моделям, 30 дней</h4>
            <dl class="system-facts">
              <template v-for="row in usageReport.models" :key="row.model">
                <dt><code>{{ row.model }}</code></dt>
                <dd>{{ row.turns }} отв. · {{ formatTokens(totalTokens(row)) }} ток. · ≈ {{ formatUsd(row.costUsd) }}</dd>
              </template>
            </dl>
          </template>

          <template v-if="usageReport.chats.length">
            <h4 class="usage-subtitle">Самые затратные чаты, 30 дней</h4>
            <dl class="system-facts">
              <template v-for="row in usageReport.chats" :key="row.id">
                <dt class="usage-chat-title">{{ row.title }}</dt>
                <dd>{{ row.turns }} отв. · {{ formatTokens(totalTokens(row)) }} ток. · ≈ {{ formatUsd(row.costUsd) }}</dd>
              </template>
            </dl>
          </template>
        </template>
      </section>

      <section v-show="settingsTab === 'server'" id="settings-panel-server" role="tabpanel" class="system-info" aria-labelledby="system-title" :aria-busy="systemBusy">
        <div class="system-heading">
          <h3 id="system-title">Сервер</h3>
          <button class="button connection-refresh" type="button" :disabled="systemBusy" @click="refreshSystem">
            {{ systemBusy ? 'Обновляем…' : 'Обновить' }}
          </button>
        </div>
        <p v-if="systemError" class="connection-error" role="alert">{{ systemError }}</p>
        <p v-else-if="!systemInfo" class="connection-copy" role="status">Получаем данные…</p>
        <template v-if="systemInfo">
          <p class="connection-copy">
            <strong>{{ systemInfo.hostname }}</strong> · работает {{ formatDuration(systemInfo.uptime) }}
          </p>

          <div v-for="disk in systemInfo.disks" :key="disk.path" class="meter-row">
            <div class="meter-label">
              <span>Диск <code>{{ disk.path }}</code></span>
              <span>{{ formatBytes(disk.used) }} из {{ formatBytes(disk.total) }} · свободно {{ formatBytes(disk.free) }}</span>
            </div>
            <div class="meter" :class="meterLevel(percent(disk.used, disk.used + disk.free))">
              <span :style="{ width: percent(disk.used, disk.used + disk.free) + '%' }"></span>
            </div>
          </div>

          <div class="meter-row">
            <div class="meter-label">
              <span>Память</span>
              <span>{{ formatBytes(systemInfo.memory.used) }} из {{ formatBytes(systemInfo.memory.total) }} · доступно {{ formatBytes(systemInfo.memory.available) }}</span>
            </div>
            <div class="meter" :class="meterLevel(percent(systemInfo.memory.used, systemInfo.memory.total))">
              <span :style="{ width: percent(systemInfo.memory.used, systemInfo.memory.total) + '%' }"></span>
            </div>
          </div>

          <div v-if="systemInfo.memory.swapTotal" class="meter-row">
            <div class="meter-label">
              <span>Подкачка</span>
              <span>{{ formatBytes(systemInfo.memory.swapUsed) }} из {{ formatBytes(systemInfo.memory.swapTotal) }}</span>
            </div>
            <div class="meter" :class="meterLevel(percent(systemInfo.memory.swapUsed, systemInfo.memory.swapTotal))">
              <span :style="{ width: percent(systemInfo.memory.swapUsed, systemInfo.memory.swapTotal) + '%' }"></span>
            </div>
          </div>

          <div class="meter-row">
            <div class="meter-label">
              <span>Процессор · {{ systemInfo.cpu.count }} ядер</span>
              <span title="Средняя нагрузка за 1, 5 и 15 минут">нагрузка {{ systemInfo.cpu.load.map(value => value.toFixed(2)).join(' / ') }}</span>
            </div>
            <div class="meter" :class="meterLevel(percent(systemInfo.cpu.load[0] ?? 0, systemInfo.cpu.count))">
              <span :style="{ width: percent(systemInfo.cpu.load[0] ?? 0, systemInfo.cpu.count) + '%' }"></span>
            </div>
          </div>

          <dl class="system-facts">
            <dt>Панель</dt>
            <dd>работает {{ formatDuration(systemInfo.app.uptime) }}, память {{ formatBytes(systemInfo.app.rss) }}, Node {{ systemInfo.app.node }}</dd>
            <dt>Права</dt>
            <dd :class="{ 'system-root': systemInfo.app.uid === 0 }">
              {{ systemInfo.app.uid === 0 ? 'root (полный доступ)' : systemInfo.app.uid === null ? 'неизвестно' : 'ограниченные (uid ' + systemInfo.app.uid + ')' }}
            </dd>
            <template v-if="typeof systemInfo.files === 'number'">
              <dt>Файлы чатов</dt>
              <dd>{{ formatBytes(systemInfo.files) }} (хранятся 30 дней)</dd>
            </template>
            <dt v-if="systemInfo.cpu.model">CPU</dt>
            <dd v-if="systemInfo.cpu.model">{{ systemInfo.cpu.model }}</dd>
          </dl>
        </template>
      </section>

      <section v-if="currentUser?.primary || instance?.update" v-show="settingsTab === 'updates'" id="settings-panel-updates" role="tabpanel" class="system-info" aria-labelledby="updates-title">
        <h3 id="updates-title">Версия и обновления</h3>
        <p v-if="!instance" class="connection-copy" role="status">Проверяем…</p>
        <template v-else>
          <dl class="system-facts">
            <dt>Установлена</dt>
            <dd>{{ instance.version }}<span v-if="instance.revision"> ({{ instance.revision }})</span></dd>
            <dt>На GitHub</dt>
            <dd>
              <template v-if="instance.latest">{{ instance.latest }}</template>
              <template v-else>—</template>
              <span v-if="instance.checkedAt"> · проверено {{ formatStamp(instance.checkedAt) }}</span>
            </dd>
            <template v-if="instance.repo">
              <dt>Репозиторий</dt>
              <dd><a :href="instance.repo" target="_blank" rel="noopener noreferrer">{{ instance.repo.replace('https://', '') }}</a></dd>
            </template>
          </dl>
          <p v-if="instance.tools === false" class="connection-error">
            На сервере нет скриптов обслуживания (<code>/opt/claude-workspace/bin</code>). Обновить панель отсюда не получится.
          </p>
          <p v-if="instance.checkError" class="connection-error">Последняя проверка не удалась: {{ instance.checkError }}</p>
          <p v-if="instance.updateAvailable" class="notice">
            Доступна версия <strong>{{ instance.latest }}</strong>.
            <a v-if="instance.repo" :href="instance.repo + '/releases/tag/' + instance.latest" target="_blank" rel="noopener noreferrer">Что нового</a>
          </p>
          <p v-else-if="instance.latest" class="connection-copy">У вас последняя версия.</p>
          <p class="connection-copy">
            Панель сама раз в сутки проверяет новые версии на GitHub, но ставит их только по кнопке. Во время обновления
            идущие ответы Claude доработают, база и настройки не меняются. Если новая версия не запустится, вернётся текущая.
          </p>
          <div class="connection-actions">
            <button class="button connection-refresh" type="button" :disabled="Boolean(instanceBusy) || instance.operation?.state === 'running'" @click="checkInstanceUpdates">
              {{ instanceBusy === 'check' ? 'Проверяем…' : 'Проверить сейчас' }}
            </button>
            <button v-if="instance.updateAvailable" class="button primary" type="button" :disabled="Boolean(instanceBusy) || instance.operation?.state === 'running'" @click="startInstanceUpdate">
              {{ instanceBusy === 'update' ? 'Запускаем…' : 'Обновить до ' + instance.latest }}
            </button>
          </div>

          <template v-if="instance.manage">
          <h3>Адрес панели</h3>
          <dl class="system-facts">
            <dt>Сейчас</dt>
            <dd>{{ instance.origin || '—' }}</dd>
          </dl>
          <p class="connection-copy">
            Чтобы открыть панель по своему домену: у регистратора домена создайте <strong>A-запись</strong> (например, <code>chat</code>)
            с IP-адресом этого сервера, подождите 5–30 минут и впишите домен ниже. Сертификат Let's Encrypt панель получит сама.
            Порты 80 и 443 должны быть открыты.
          </p>
          <form class="agent-form" @submit.prevent="changeDomain(false)">
            <div class="agent-form-row">
              <label class="agent-field agent-field-grow">
                <span>Домен</span>
                <input v-model="domainInput" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="chat.example.ru" maxlength="253">
              </label>
            </div>
            <div class="connection-actions">
              <button class="button primary" type="submit" :disabled="Boolean(instanceBusy) || instance.operation?.state === 'running'">
                {{ instanceBusy === 'domain' ? 'Запускаем…' : 'Перевести на домен' }}
              </button>
              <button v-if="instance.domain" class="button connection-refresh" type="button" :disabled="Boolean(instanceBusy) || instance.operation?.state === 'running'" @click="changeDomain(true)">
                Вернуть адрес по IP
              </button>
            </div>
          </form>
          </template>

          <template v-if="instance.operation">
            <h3>Последняя операция</h3>
            <p :class="instance.operation.state === 'error' ? 'connection-error' : 'connection-copy'" role="status">
              {{ instance.operation.kind === 'update' ? 'Обновление' : instance.operation.kind === 'domain' ? 'Смена адреса' : 'Операция' }}:
              <template v-if="instance.operation.state === 'running'"><span class="loading-symbol" aria-hidden="true"></span> идёт…</template>
              <template v-else-if="instance.operation.state === 'ok'">готово.</template>
              <template v-else>ошибка.</template>
              {{ instance.operation.message }}
              <span class="connection-copy"> ({{ formatStamp(instance.operation.at) }})</span>
            </p>
            <div v-if="instanceRestarted" class="connection-actions">
              <button class="button primary" type="button" @click="reloadPage">Панель обновлена — перезагрузить страницу</button>
            </div>
          </template>
          <p v-if="instanceError" class="connection-error" role="alert">{{ instanceError }}</p>
        </template>
      </section>

      <section v-if="cloudAllowed" v-show="settingsTab === 'cloud'" id="settings-panel-cloud" role="tabpanel" class="system-info" aria-labelledby="cloud-title">
        <h3 id="cloud-title">Облачные диски</h3>
        <p v-if="!cloud" class="connection-copy" role="status">Проверяем…</p>
        <template v-else-if="!cloud.installed">
          <p class="connection-copy">
            Для облака нужна программа <strong>rclone</strong>, а на сервере её пока нет.
            Попросите Claude в режиме «Сервер» установить её в <code>/opt/claude-workspace/rclone</code>, затем откройте эту вкладку снова.
          </p>
        </template>
        <template v-else>
          <p class="connection-copy">rclone {{ cloud.version }}. Ключи доступа хранятся только на сервере. Облако доступно только главной учётной записи.</p>

          <details class="cloud-help">
            <summary>Пошаговая инструкция: что скачать и что нажимать</summary>
            <div class="cloud-help-body">
              <p>На сервере rclone уже установлен. Пароли и токены вводите только в форму ниже, в чат их не отправляйте.</p>

              <h4>Яндекс.Диск — пароль приложения (скачивать ничего не нужно)</h4>
              <ol>
                <li>Откройте <a href="https://id.yandex.ru/security/app-passwords" target="_blank" rel="noopener noreferrer">id.yandex.ru/security/app-passwords</a> и войдите в свой аккаунт.</li>
                <li>Создайте пароль приложения типа «Файлы» (WebDAV), назовите его, например, «Claude Workspace».</li>
                <li>Скопируйте пароль сразу: повторно Яндекс его не покажет.</li>
                <li>Ниже выберите тип «Яндекс.Диск» с паролем приложения, имя <code>yadisk</code>, логин Яндекса и этот пароль. Нажмите «Подключить».</li>
              </ol>

              <h4>Google Drive (и Яндекс через OAuth) — токен со своего компьютера</h4>
              <ol>
                <li>На своём ПК откройте <a href="https://rclone.org/downloads/" target="_blank" rel="noopener noreferrer">rclone.org/downloads</a>.</li>
                <li><strong>Windows:</strong> скачайте архив «Windows / Intel/AMD 64 Bit», щёлкните по нему правой кнопкой → «Извлечь все».</li>
                <li>Откройте извлечённую папку, в которой лежит <code>rclone.exe</code>. Щёлкните по адресной строке проводника, напишите <code>cmd</code> и нажмите Enter — откроется чёрное окно.</li>
                <li>Вставьте команду и нажмите Enter:<pre>rclone.exe authorize "drive"</pre>Для Яндекса вместо <code>"drive"</code> напишите <code>"yandex"</code>.</li>
                <li><strong>macOS или Linux:</strong> распакуйте архив для своей системы, откройте терминал в этой папке и выполните:<pre>./rclone authorize "drive"</pre></li>
                <li>Откроется браузер. Войдите в аккаунт и разрешите доступ. Если браузер не открылся, скопируйте в него ссылку <code>http://127.0.0.1:53682/…</code> из окна.</li>
                <li>В окне появится строка вида <code>{"access_token":"…","expiry":"…"}</code> между пометками «Paste the following…» и «End paste». Скопируйте её целиком, от <code>{</code> до <code>}</code>, без самих пометок.</li>
                <li>В Windows: выделите мышью и нажмите Enter (или Ctrl+C). Если строка перенесена на несколько строк, проверьте, что скопирована вся.</li>
                <li>Ниже выберите тип диска, впишите имя (например, <code>gdrive</code>), вставьте строку в поле «Токен» и нажмите «Подключить».</li>
                <li>После подключения rclone на своём ПК можно удалить.</li>
              </ol>
              <p>Токен даёт панели доступ ко всему диску. Отозвать его можно в <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">настройках аккаунта Google</a>.</p>

              <h4>Облако Mail.ru</h4>
              <ol>
                <li>Откройте <a href="https://account.mail.ru/user/2-step-auth/passwords/" target="_blank" rel="noopener noreferrer">пароли для внешних приложений</a>.</li>
                <li>Создайте пароль с доступом к Облаку и скопируйте его.</li>
                <li>Ниже выберите «Облако Mail.ru», впишите имя <code>mailru</code>, полный адрес почты и этот пароль.</li>
                <li>Если вход отклоняется, проверьте, разрешает ли ваш тариф Mail.ru доступ из сторонних программ.</li>
              </ol>

              <h4>Другой WebDAV (Nextcloud и т. п.)</h4>
              <ol>
                <li>В своём облаке найдите адрес WebDAV (в Nextcloud: «Файлы» → «Настройки» внизу слева) и создайте пароль приложения.</li>
                <li>Ниже выберите «Другой WebDAV», впишите адрес, начинающийся с <code>https://</code>, логин и пароль.</li>
              </ol>

              <h4>После подключения</h4>
              <ul>
                <li>«Открыть» у диска — проверка: должен появиться список папок.</li>
                <li>Кнопка ☁ рядом с 📎 прикладывает файл из облака к сообщению (до 25 МБ).</li>
                <li>«☁ В облако» у файла в чате сохраняет его на диск.</li>
                <li>«Резервная копия базы» сохраняет чаты и настройки панели в выбранную папку.</li>
              </ul>

              <h4>Если не получилось</h4>
              <ul>
                <li>401 или «unauthorized»: нужен именно пароль приложения, а не обычный пароль.</li>
                <li>«Токен должен быть JSON»: скопирована не вся строка или вместе с пометками.</li>
                <li>Нет ответа за 2 минуты: повторите позже; если повторяется, пришлите текст ошибки в чат.</li>
              </ul>
            </div>
          </details>
          <ul v-if="cloud.remotes.length" class="cloud-remotes">
            <li v-for="remote in cloud.remotes" :key="remote.name">
              <span><strong>{{ remote.name }}</strong> <small>{{ remote.type }}</small></span>
              <span class="cloud-remote-actions">
                <button type="button" class="button connection-refresh" @click="cloudRemote = remote.name; cloudPath = ''; openCloud({ kind: 'attach' })">Открыть</button>
                <button type="button" class="button connection-refresh" @click="cloudRemote = remote.name; cloudPath = 'claude-workspace-backup'; openCloud({ kind: 'backup' })">Резервная копия базы</button>
                <button type="button" class="button connection-refresh cloud-remove" @click="askRemoveCloudRemote(remote.name)">Отключить</button>
              </span>
            </li>
          </ul>
          <p v-else class="connection-copy">Дисков пока нет. Подключите первый ниже.</p>

          <h3>Подключить диск</h3>
          <form class="agent-form" @submit.prevent="addCloudRemote">
            <div class="agent-form-row">
              <label class="agent-field agent-field-grow">
                Тип
                <select v-model="cloudForm.kind" class="chip-select">
                  <option v-for="kind in cloudKinds" :key="kind.value" :value="kind.value">{{ kind.label }}</option>
                </select>
              </label>
              <label class="agent-field">
                Имя <small>латиницей</small>
                <input v-model="cloudForm.name" type="text" maxlength="32" pattern="[A-Za-z0-9][A-Za-z0-9_\-]*" placeholder="yadisk" required autocomplete="off">
              </label>
            </div>
            <template v-if="cloudForm.kind === 'yandex-webdav' || cloudForm.kind === 'mailru' || cloudForm.kind === 'webdav'">
              <label v-if="cloudForm.kind === 'webdav'" class="agent-field">
                Адрес WebDAV
                <input v-model="cloudForm.url" type="url" placeholder="https://cloud.example.com/remote.php/dav/files/user/" required autocomplete="off">
              </label>
              <div class="agent-form-row">
                <label class="agent-field agent-field-grow">
                  {{ cloudForm.kind === 'mailru' ? 'Почта' : 'Логин' }}
                  <input v-model="cloudForm.user" type="text" required autocomplete="off">
                </label>
                <label class="agent-field agent-field-grow">
                  {{ cloudForm.kind === 'webdav' ? 'Пароль' : 'Пароль приложения' }}
                  <input v-model="cloudForm.pass" type="password" required autocomplete="new-password">
                </label>
              </div>
              <p v-if="cloudForm.kind === 'yandex-webdav'" class="connection-copy">
                Пароль приложения создаётся в Яндекс ID → «Безопасность» → «Пароли приложений» → «Файлы (WebDAV)». Обычный пароль от Яндекса не подойдёт.
              </p>
              <p v-else-if="cloudForm.kind === 'mailru'" class="connection-copy">
                Пароль приложения создаётся в настройках почты Mail.ru → «Безопасность» → «Пароли для внешних приложений».
              </p>
            </template>
            <template v-else>
              <div class="connection-copy">
                <p>
                  <strong>Проще всего:</strong> впишите имя диска и войдите в аккаунт прямо во встроенном браузере сервера.
                  Токен панель получит сама, вставлять ничего не нужно.
                </p>
                <div class="connection-actions">
                  <button type="button" class="button primary" :disabled="cloudFormBusy || cloudOAuthActive || !cloudForm.name" @click="startCloudOAuth">🌐 Войти через встроенный браузер</button>
                  <button v-if="cloudOAuthActive" type="button" class="button" @click="cancelCloudOAuth">Отменить вход</button>
                  <button v-if="cloudOAuthActive && cloudOAuth?.status === 'waiting'" type="button" class="button" @click="openBrowserWindow">Показать браузер</button>
                </div>
                <p v-if="cloudOAuth" :class="cloudOAuth.status === 'error' ? 'connection-error' : ''" role="status">{{ cloudOAuth.message }}</p>
                <template v-if="cloudOAuth?.status === 'waiting'">
                  <p><small>Если после входа браузер показал «Не удаётся получить доступ к сайту 127.0.0.1», а здесь ничего не изменилось, скопируйте адрес из его строки и вставьте сюда:</small></p>
                  <div class="connection-actions">
                    <input v-model="cloudOAuthUrl" type="text" placeholder="http://127.0.0.1:53682/?state=…&amp;code=…" autocomplete="off">
                    <button type="button" class="button" :disabled="!cloudOAuthUrl" @click="completeCloudOAuth">Готово</button>
                  </div>
                </template>
              </div>
              <p class="connection-copy"><small>Запасной способ: токен с вашего компьютера.</small></p>
              <label class="agent-field">
                Токен <small>JSON целиком</small>
                <textarea v-model="cloudForm.token" rows="3" required placeholder="{&quot;access_token&quot;:&quot;…&quot;,…}" />
              </label>
              <p class="connection-copy">
                Токен получают на своём компьютере с браузером: установите rclone и выполните
                <code>{{ cloudForm.kind === 'google-drive' ? 'rclone authorize "drive"' : 'rclone authorize "yandex"' }}</code>.
                Откроется вход в аккаунт, после него rclone напечатает JSON. Вставьте его сюда.
              </p>
            </template>
            <p v-if="cloudFormError" class="connection-error" role="alert">{{ cloudFormError }}</p>
            <div class="connection-actions">
              <button class="button primary" type="submit" :disabled="cloudFormBusy">{{ cloudFormBusy ? 'Подключаем…' : 'Подключить' }}</button>
            </div>
          </form>
        </template>
      </section>

      <section v-show="settingsTab === 'look'" id="settings-panel-look" role="tabpanel" class="system-info" aria-labelledby="look-title">
        <h3 id="look-title">Цветовая тема</h3>
        <p class="connection-copy">Тема сохраняется для вашей учётной записи и применяется на всех устройствах.</p>
        <ul class="theme-grid">
          <li v-for="theme in themeOptions" :key="theme.key">
            <button
              type="button"
              class="theme-card"
              :class="{ 'theme-card-active': prefs.theme === theme.key }"
              :aria-pressed="prefs.theme === theme.key"
              :title="theme.note"
              @click="updatePrefs({ theme: theme.key })"
            >
              <span class="theme-swatch" aria-hidden="true">
                <span class="theme-swatch-side" :style="{ background: theme.swatch[0] }">
                  <i :style="{ background: theme.swatch[4] }" />
                  <i :style="{ background: theme.swatch[1], opacity: .5 }" />
                  <i :style="{ background: theme.swatch[1], opacity: .5 }" />
                </span>
                <span class="theme-swatch-main" :style="{ background: theme.swatch[2] }">
                  <i :style="{ background: theme.swatch[3], height: '14px', border: '1px solid #8883' }" />
                  <i :style="{ background: theme.swatch[4], width: '40%', marginLeft: 'auto' }" />
                </span>
              </span>
              <strong>{{ theme.label }}</strong>
              <small>{{ theme.note }}</small>
            </button>
          </li>
        </ul>
        <h3>Текст и плотность</h3>
        <div class="look-options">
          <label>
            Размер текста
            <select class="chip-select" :value="prefs.fontSize" @change="updatePrefs({ fontSize: ($event.target as HTMLSelectElement).value as Prefs['fontSize'] })">
              <option value="small">Мелкий</option>
              <option value="normal">Обычный</option>
              <option value="large">Крупный</option>
            </select>
          </label>
          <label class="look-check">
            <input type="checkbox" :checked="prefs.compact" @change="updatePrefs({ compact: ($event.target as HTMLInputElement).checked })">
            Компактный вид: меньше отступов в чате и списке
          </label>
        </div>
        <p v-if="prefsError" class="connection-error" role="alert">{{ prefsError }}</p>
      </section>

      <section v-show="settingsTab === 'access'" id="settings-panel-access" role="tabpanel" class="system-info access-panel" aria-labelledby="access-title">
        <h3 id="access-title">Моя учётная запись</h3>
        <p v-if="currentUser" class="connection-copy">
          <strong>{{ currentUser.displayName }}</strong> · логин <code>{{ currentUser.username }}</code>
          · {{ currentUser.role === 'admin' ? 'администратор' : 'пользователь' }}
        </p>
        <p v-if="instance" class="connection-copy">
          Версия панели: <strong>{{ instance.version }}</strong><span v-if="instance.revision"> ({{ instance.revision }})</span>
          <template v-if="instance.update && instance.updateAvailable"> · доступна {{ instance.latest }}</template>
        </p>
        <form class="access-pass" autocomplete="on" @submit.prevent="changeOwnPassword">
          <input type="text" name="username" autocomplete="username" :value="currentUser?.username ?? ''" hidden readonly>
          <label>Текущий пароль
            <input v-model="passCurrent" type="password" autocomplete="current-password" maxlength="512" required>
          </label>
          <label>Новый пароль <small>не короче 10 символов</small>
            <input v-model="passNext" type="password" autocomplete="new-password" maxlength="512" required>
          </label>
          <label>Повторите новый пароль
            <input v-model="passRepeat" type="password" autocomplete="new-password" maxlength="512" required>
          </label>
          <p v-if="passError" class="connection-error" role="alert">{{ passError }}</p>
          <p v-if="passDone" class="connection-success" role="status">{{ passDone }}</p>
          <div class="connection-actions">
            <button class="button primary" type="submit" :disabled="passBusy || !passCurrent || !passNext">
              {{ passBusy ? 'Меняем…' : 'Сменить пароль' }}
            </button>
          </div>
        </form>

        <template v-if="isAdmin">
          <div class="system-heading access-users-heading">
            <h3>Учётные записи</h3>
            <button class="button connection-refresh" type="button" :disabled="usersBusy" @click="startNewUser">+ Новая учётка</button>
          </div>
          <p class="connection-copy">
            Каждый видит только свои чаты и файлы. Новая учётка по умолчанию может только обычный чат.
            Права проверяет сервер, их нельзя обойти из браузера.
          </p>
          <p v-if="usersError" class="connection-error" role="alert">{{ usersError }}</p>
          <ul class="user-list">
            <li v-for="item in usersList" :key="item.id" :class="{ 'user-disabled': item.disabled, 'user-selected': userForm?.id === item.id }">
              <button type="button" class="user-open" @click="editUser(item)">
                <span class="user-name">
                  {{ item.displayName }} <code>{{ item.username }}</code>
                  <span v-if="item.primary" class="user-tag">главная</span>
                  <span v-if="item.id === currentUser?.id" class="user-tag">вы</span>
                  <span v-if="item.disabled" class="user-tag user-tag-off">отключена</span>
                </span>
                <span class="user-meta">
                  {{ userSummary(item) }}
                  · сегодня ответов: {{ item.answersToday ?? 0 }}
                  · вход: {{ item.lastLoginAt ? formatDate(item.lastLoginAt) : 'не входил' }}
                </span>
              </button>
              <button
                v-if="!item.primary && item.id !== currentUser?.id"
                type="button"
                class="user-delete"
                :aria-label="'Удалить ' + item.username"
                title="Удалить учётку"
                @click="confirmDeleteUser(item)"
              >×</button>
            </li>
          </ul>

          <form v-if="userForm" class="user-form" @submit.prevent="saveUserForm">
            <h4>{{ userForm.id ? 'Учётка «' + userForm.username + '»' : 'Новая учётная запись' }}</h4>
            <div class="user-form-grid">
              <label>Логин
                <input v-model="userForm.username" type="text" :disabled="Boolean(userForm.id)" maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="например, kid" required>
              </label>
              <label>Имя
                <input v-model="userForm.displayName" type="text" maxlength="60" autocomplete="off" placeholder="как показывать">
              </label>
              <label>{{ userForm.id ? 'Новый пароль' : 'Пароль' }} <small>{{ userForm.id ? 'пусто — не менять' : 'от 10 символов' }}</small>
                <input v-model="userForm.password" type="password" maxlength="512" autocomplete="new-password" :required="!userForm.id">
              </label>
              <label>Роль
                <select v-model="userForm.role" :disabled="userForm.primary || userForm.id === currentUser?.id">
                  <option value="user">Пользователь</option>
                  <option value="admin">Администратор</option>
                </select>
              </label>
            </div>
            <p v-if="userForm.role === 'admin' && !userForm.primary" class="role-note">
              Администратор управляет учётками и подключением, ему доступны все модели и режимы чтения и черновика.
              Режимы с доступом к серверу (Сервер, AUTO, AUTO root) есть только у главной учётки.
            </p>

            <fieldset v-if="userForm.role === 'user'" class="user-perms">
              <legend>Режимы</legend>
              <label class="perm-check"><input type="checkbox" checked disabled> Обычный чат</label>
              <label v-for="mode in permissionModes" :key="mode.value" class="perm-check" :class="{ 'perm-danger': mode.danger }">
                <input
                  type="checkbox"
                  :checked="userForm.permissions.modes.includes(mode.value)"
                  @change="toggleListItem(userForm.permissions.modes, mode.value, ($event.target as HTMLInputElement).checked)"
                > {{ mode.label }}
              </label>
              <p class="perm-note">
                ⚡ Режимы «Сервер», AUTO и AUTO root (команды от root) доступны только главной учётке и выдать их нельзя.
              </p>
            </fieldset>
            <fieldset v-if="userForm.role === 'user'" class="user-perms">
              <legend>Модели и глубина</legend>
              <label v-for="model in permissionModels" :key="model.value" class="perm-check">
                <input
                  type="checkbox"
                  :checked="userForm.permissions.models.includes(model.value)"
                  @change="toggleListItem(userForm.permissions.models, model.value, ($event.target as HTMLInputElement).checked)"
                > {{ model.label }}
              </label>
              <label class="perm-inline">Глубина не выше
                <select v-model="userForm.permissions.maxEffort">
                  <option value="low">Быстро</option>
                  <option value="medium">Вдумчиво</option>
                  <option value="high">Глубоко</option>
                </select>
              </label>
            </fieldset>
            <fieldset v-if="userForm.role === 'user'" class="user-perms">
              <legend>Ограничения и вкладки</legend>
              <label class="perm-inline">Ответов в сутки
                <input v-model.number="userForm.permissions.dailyLimit" type="number" min="0" max="10000" step="1"> <small>0 — без ограничения</small>
              </label>
              <label class="perm-check"><input v-model="userForm.permissions.usage" type="checkbox"> Видеть лимиты подписки и свой расход</label>
              <label class="perm-check"><input v-model="userForm.permissions.server" type="checkbox"> Видеть вкладку «Сервер» (диск, память)</label>
            </fieldset>
            <fieldset v-if="currentUser?.primary && !userForm.primary" class="user-perms">
              <legend>Обслуживание</legend>
              <label class="perm-check"><input v-model="userForm.permissions.update" type="checkbox"> Обновлять панель (проверка и установка последней версии из репозитория)</label>
              <p class="perm-note">
                Ставится только последняя версия из вашего репозитория через cw-update, с автоматическим откатом.
                При обновлении панель перезапускается для всех. Право выдаёт только главная учётка.
              </p>
            </fieldset>
            <label v-if="userForm.id && !userForm.primary && userForm.id !== currentUser?.id" class="perm-check perm-danger">
              <input v-model="userForm.disabled" type="checkbox"> Отключить учётку (вход закрыт, текущий ответ остановится)
            </label>

            <p v-if="userFormError" class="connection-error" role="alert">{{ userFormError }}</p>
            <p v-if="userFormDone" class="connection-success" role="status">{{ userFormDone }}</p>
            <div class="connection-actions">
              <button class="button connection-refresh" type="button" :disabled="userFormBusy" @click="userForm = null">Закрыть</button>
              <button class="button primary" type="submit" :disabled="userFormBusy">
                {{ userFormBusy ? 'Сохраняем…' : userForm.id ? 'Сохранить' : 'Создать' }}
              </button>
            </div>
          </form>
        </template>
      </section>
    </dialog>
  </div>
</template>

<style src="./assets/workspace.css"></style>

<style scoped>
.settings-link {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 10px;
  padding: 9px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font-size: .88rem;
  text-align: left;
}

.settings-link:hover { border-color: var(--sb-line); background: var(--sb-active); }
.settings-link span { color: var(--sidebar-muted); font-size: 1rem; line-height: 1; }

.rename-trigger {
  display: inline-flex;
  flex: none;
  min-width: 40px;
  min-height: 36px;
  justify-content: center;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--panel);
  color: var(--ink);
  font-size: .82rem;
}

.rename-trigger:hover { background: var(--soft); }
.rename-trigger [aria-hidden] { font-size: 1rem; line-height: 1; }
.rename-dialog { width: min(440px, calc(100vw - 24px)); }

.project-return {
  min-height: 36px;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--good-ink);
  font: inherit;
  font-size: .82rem;
  text-align: left;
  text-decoration: underline;
}
.project-activity {
  padding: 11px 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: .86rem;
}
.project-activity h2 { margin: 0 0 6px; font-size: .88rem; font-weight: 650; }
.project-steps { margin: 0; padding-left: 1.15rem; line-height: 1.6; }
.project-steps code { margin-left: .5em; color: var(--muted); overflow-wrap: anywhere; }
.project-approval { padding: 10px; margin-top: 8px; border: 1px solid var(--line-strong); border-radius: 7px; background: var(--panel); }
.project-approval p { margin: 4px 0 8px; line-height: 1.5; overflow-wrap: anywhere; }
.project-approval-error { color: var(--danger-ink); }
.project-approval-command { margin: 6px 0 8px; padding: 8px 10px; max-height: 260px; overflow: auto; border-radius: 6px; background: var(--code-bg); color: var(--code-ink); font: .82rem/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.project-approval-actions { display: flex; flex-wrap: wrap; gap: 7px; }
.project-approval-trust { border-color: var(--warn-line); color: var(--warn-ink); }
.command-notice {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  max-width: 860px;
  margin: 0 auto 8px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}
.command-notice pre { flex: 1; margin: 0; white-space: pre-wrap; font: inherit; font-size: .88rem; max-height: 40vh; overflow: auto; }
.slash-suggestions {
  max-width: 860px;
  max-height: 260px;
  margin: 0 auto 6px;
  padding: 4px;
  overflow: auto;
  list-style: none;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}
.slash-suggestions li { padding: 5px 8px; border-radius: 6px; cursor: pointer; font-size: .88rem; }
.slash-suggestions li span { color: var(--muted, inherit); opacity: .8; }
.slash-suggestions li.active, .slash-suggestions li:hover { background: var(--soft); }
.project-steps-history { margin: 0 0 2px; }
.project-steps-history summary { cursor: pointer; color: var(--muted); font-size: .82rem; user-select: none; }
.project-steps-history[open] summary { margin-bottom: 4px; }
.project-steps-history .project-steps { max-height: 320px; overflow: auto; }

.connection-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px 12px;
  margin: 12px clamp(12px, 4vw, 58px) 0;
  padding: 10px 13px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--soft-2);
  color: var(--muted);
  font-size: .85rem;
  line-height: 1.5;
}

.connection-notice button {
  padding: 1px 3px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--good-ink);
  font-weight: 650;
  text-decoration: underline;
}

.connection-dialog {
  width: min(520px, calc(100vw - 24px));
  max-height: calc(100dvh - 24px);
  overflow: auto;
  padding: clamp(16px, 5vw, 25px);
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 18px 65px #17202026;
}

.connection-dialog::backdrop { background: #17202085; }
.connection-header { display: flex; justify-content: space-between; align-items: center; gap: 15px; margin-bottom: 16px; }
.connection-header h2 { margin: 0; font-size: clamp(1.35rem, 5vw, 1.65rem); font-weight: 650; letter-spacing: -.035em; }
.connection-close {
  display: grid;
  width: 34px;
  height: 34px;
  padding: 0;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: 1.3rem;
}

.connection-form { display: grid; gap: 14px; }
.connection-modes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; border: 0; }
.connection-modes legend, .connection-key label, .rename-field label { margin-bottom: 7px; color: var(--ink); font-size: .85rem; font-weight: 650; }
.connection-option {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  cursor: pointer;
  font-size: .9rem;
}

.connection-option-active { border-color: var(--focus); background: var(--soft); }
.connection-option input { margin: 4px 0 0; accent-color: var(--focus); }
.connection-option-status { display: block; margin-top: 4px; color: var(--muted); line-height: 1.35; }
.connection-help { padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
.connection-key label, .terminal-entry label, .rename-field label { display: block; }
.connection-key input, .terminal-entry input, .rename-field input {
  width: 100%;
  min-height: 42px;
  margin-bottom: 7px;
  padding: 7px 10px;
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  background: var(--panel);
  color: var(--ink);
}

.connection-copy, .connection-error { margin: 0; color: var(--muted); font-size: .85rem; line-height: 1.5; }
.connection-error { color: var(--danger-ink); }
.connection-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.connection-refresh { border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
.connection-refresh:hover:not(:disabled), .connection-close:hover:not(:disabled) { background: var(--soft); }
.terminal-heading, .terminal-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.terminal-heading { justify-content: space-between; font-size: .9rem; }
.connection-copy + .terminal-actions { margin-top: 10px; }
.terminal-screen {
  max-height: 180px;
  margin: 10px 0;
  padding: 10px;
  overflow: auto;
  border-radius: 6px;
  background: var(--code-bg);
  color: var(--code-ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: .78rem/1.5 ui-monospace, monospace;
}
.terminal-auth-link {
  display: inline-block;
  margin-bottom: 8px;
  color: var(--good-ink);
  font-weight: 650;
  font-size: .87rem;
}
.terminal-entry { margin-top: 8px; font-size: .85rem; }
.terminal-entry > div { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 5px; }
.terminal-entry input { flex: 1 1 170px; min-width: 0; margin: 0; }
.terminal-entry button { align-self: stretch; }

@media (max-width: 560px) {
  .rename-caption { display: none; }
}

@media (max-width: 425px) {
  .connection-modes { grid-template-columns: minmax(0, 1fr); }
}

/* ── Окно настроек: вкладки, компактные кнопки, постоянная высота ── */
.settings-dialog {
  width: min(640px, calc(100vw - 24px));
  height: min(720px, calc(100dvh - 24px));
  padding: 0;
  overflow: hidden;
}
.settings-dialog[open] { display: flex; flex-direction: column; }
.settings-dialog .connection-header { flex: none; margin: 0; padding: 16px 20px 10px; }
.settings-dialog .connection-header h2 { font-size: 1.3rem; }
.settings-tabs {
  flex: none; display: flex; gap: 2px; padding: 0 16px; border-bottom: 1px solid var(--line); overflow-x: auto;
}
.settings-tab {
  display: inline-flex; align-items: center; gap: 6px; margin-bottom: -1px; padding: 9px 12px;
  border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--muted);
  font: inherit; font-size: .88rem; font-weight: 600; white-space: nowrap; cursor: pointer;
}
.settings-tab:hover { color: var(--ink); }
.settings-tab-active { border-bottom-color: var(--focus); color: var(--ink); }
.settings-tab-badge { padding: 1px 6px; border-radius: 99px; background: var(--soft); color: var(--good-ink); font-size: .72rem; }
.settings-tab-badge.meter-warn { background: var(--warn-bg); color: var(--warn-ink); }
.settings-tab-badge.meter-danger { background: var(--danger-bg); color: var(--danger-ink); }
.settings-dialog .connection-form,
.settings-dialog .system-info { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 16px 20px 20px; border-top: 0; }
.settings-dialog .connection-form { align-content: start; }
.settings-dialog .system-heading h3 { font-size: .95rem; }
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
.settings-dialog .connection-close { width: 32px; height: 32px; font-size: 1.15rem; }
.settings-dialog .connection-option { padding: 9px 10px; font-size: .88rem; }
.settings-dialog .connection-help { padding: 10px; }
.settings-dialog .usage-table th, .settings-dialog .usage-table td { padding: 6px 8px; }
.settings-dialog .usage-table tbody th { font-weight: 600; }
@media (max-width: 560px) {
  .settings-dialog { height: calc(100dvh - 16px); width: calc(100vw - 16px); }
  .settings-dialog .connection-header { padding: 12px 14px 8px; }
  .settings-tabs { padding: 0 8px; }
  .settings-dialog .connection-form, .settings-dialog .system-info { padding: 14px; }
}

/* ---------- Левое меню: компактные кнопки внизу с подсказками ---------- */
.sidebar-tools { display: flex; flex: none; gap: 4px; }
.sidebar-tool {
  position: relative; display: grid; place-items: center; width: 32px; height: 32px; padding: 0;
  border: 1px solid var(--sb-line); border-radius: 8px; background: transparent;
  color: var(--sidebar-ink); font-size: .98rem; line-height: 1;
}
.sidebar-tool:hover, .sidebar-tool:focus-visible { border-color: var(--sidebar-muted); background: var(--sb-hover); }
.sidebar-tool::after {
  content: attr(data-tip); position: absolute; z-index: 8; right: 0; bottom: calc(100% + 8px);
  padding: 5px 8px; border: 1px solid var(--sb-line); border-radius: 6px; background: var(--sb-menu);
  color: var(--sidebar-ink); box-shadow: 0 6px 18px #0000004d; font-size: .76rem; white-space: nowrap;
  opacity: 0; pointer-events: none; transform: translateY(3px); transition: opacity .12s ease .2s, transform .12s ease .2s;
}
.sidebar-tool:hover::after, .sidebar-tool:focus-visible::after { opacity: 1; transform: none; }
.account-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (pointer: coarse) { .sidebar-tool { width: 40px; height: 40px; } }

/* ---------- Окно браузера сервера ---------- */
/* Составной селектор нужен, чтобы перебить ширину .connection-dialog (520px). */
.connection-dialog.browser-dialog {
  width: min(1440px, calc(100vw - 32px)); height: min(920px, calc(100dvh - 32px));
  min-width: min(520px, 100vw); min-height: 360px; max-width: 100vw; max-height: 100dvh;
  padding: 0; overflow: hidden; resize: both;
}
.connection-dialog.browser-dialog-max {
  width: 100vw; height: 100dvh; margin: 0; border: 0; border-radius: 0; resize: none;
}
.browser-shell { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; background: var(--panel); }
.browser-shell:fullscreen { width: 100vw; height: 100vh; }
.browser-bar {
  display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 6px 12px;
  padding: 8px 10px 8px 14px; border-bottom: 1px solid var(--line); background: var(--soft-2);
}
.browser-title { margin: 0; font-size: 1rem; font-weight: 650; white-space: nowrap; }
.browser-note { flex: 1; min-width: 0; overflow: hidden; color: var(--muted); font-size: .78rem; text-overflow: ellipsis; white-space: nowrap; }
.browser-tools { display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }
.browser-tool {
  display: inline-flex; align-items: center; gap: 6px; min-height: 34px; padding: 5px 11px;
  border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel);
  color: var(--ink); font: inherit; font-size: .85rem; font-weight: 600;
}
.browser-tool [aria-hidden] { font-size: 1.05rem; line-height: 1; }
.browser-tool:hover:not(:disabled) { border-color: var(--focus); background: var(--soft); }
.browser-tool[aria-pressed="true"] { border-color: var(--focus); background: var(--soft); box-shadow: inset 0 0 0 1px var(--focus); }
.browser-tool:disabled { opacity: .5; }
.browser-tool-danger { color: var(--danger-ink); }
.browser-tool-danger:hover:not(:disabled) { border-color: var(--danger); background: var(--danger-bg); }
.browser-tool-close { width: 34px; padding: 0; justify-content: center; font-size: 1.2rem; }
.browser-status { margin: 12px 14px 0; color: var(--muted); }
.browser-warning { color: var(--danger); }
.browser-diag { margin: 10px 14px 0; display: grid; gap: 10px; }
.browser-checks { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; font-size: 13px; color: var(--muted); }
.browser-checks li span { display: inline-block; width: 1.2em; }
.browser-checks li.bad { color: var(--danger); }
.browser-diag-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.browser-pages { width: 100%; box-sizing: border-box; font: 13px/1.4 ui-monospace, monospace; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: inherit; resize: vertical; }
.browser-shell .browser-frame { flex: 1; width: 100%; height: auto; min-height: 0; border: 0; border-radius: 0; background: #000; }
@media (max-width: 900px) {
  .browser-tool-label { display: none; }
  .browser-tool { width: 34px; padding: 0; justify-content: center; }
  .browser-note { display: none; }
}
@media (max-width: 730px) {
  .connection-dialog.browser-dialog { width: 100vw; height: 100dvh; margin: 0; border: 0; border-radius: 0; resize: none; }
}
</style>
