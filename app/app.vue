<script setup lang="ts">
import type { PlanWindow, PlanLimits, UsageReport } from '~/utils/usage'
import type { SystemInfo } from '~/utils/system'
import type { InstanceStatus } from '~/utils/instance'
import { themeOptions, type Prefs } from '~/utils/prefs'
import type { Permissions } from '~/utils/access'
import type { ConfirmState } from '~/utils/confirm'
import type { AssistantStatus, ConnectionStatus } from '~/utils/connection'
import type { NamePrompt } from '~/utils/name-dialog'
import { useSlash } from '~/composables/useSlash'
import { useChatList, type ChatGroup, type ChatMenu } from '~/composables/useChatList'
import { useAgents } from '~/composables/useAgents'
import { useSend, type ChatListResponse, type Outgoing, type TurnUsage } from '~/composables/useSend'
import { useUploads } from '~/composables/useUploads'
import { useChatSettings } from '~/composables/useChatSettings'
import type { Chat, RunInfo, ServerLockInfo } from '~/utils/chat'
import type { SidebarContext } from '~/utils/sidebar'
import type { CloudPurpose, ComposerContext, PendingFile } from '~/utils/composer'
import type { Attachment, Message, ProjectRun } from '~/utils/messages'
import type { CloudEntry, CloudInfo, CloudRemote } from '~/utils/cloud'
import type { Session } from '~/utils/session'
type NameDialogApi = { open: (prompt: NamePrompt) => Promise<void>; close: () => void; busy: boolean }
type CloudDialogApi = {
  open: (purpose: CloudPurpose, remotes: CloudRemote[]) => Promise<void>
  setLocation: (remote: string, path: string) => void
  close: () => void
}




const lastModel = ref('')
// Последняя фактически ответившая модель, иначе выбранная, иначе модель по умолчанию сервера.
const currentModelLabel = computed(() => lastModel.value
  || selectedModel.value
  || assistant.value?.defaultModel
  || '')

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
// Окна ввода названия — components/NameDialog.vue (группы и переименование чата).
const nameDialog = ref<NameDialogApi | null>(null)
const confirmDialog = ref<{ open: (state: ConfirmState) => void; close: () => void } | null>(null)
const planLimitsState = ref<PlanLimits | null>(null)
const usageReport = ref<UsageReport | null>(null)
const usageBusy = ref(false)
const usageError = ref('')
const lastTurnUsage = ref<TurnUsage | null>(null)
let limitsTimer: ReturnType<typeof setInterval> | undefined
const systemInfo = ref<SystemInfo | null>(null)
const systemBusy = ref(false)
const systemError = ref('')
const renameDialog = ref<NameDialogApi | null>(null)
const connectionDialog = ref<HTMLDialogElement | null>(null)
const connectionSettings = ref<{ open: () => void; clear: () => void; saving: boolean } | null>(null)
const thread = ref<HTMLElement | null>(null)
const composer = ref<HTMLTextAreaElement | null>(null)
const copyLabel = ref('')
const outgoing = ref<Outgoing | null>(null)
const serverRuns = ref<RunInfo[]>([])
const backgroundBusy = ref(false)
// ---------- Вложения ---------- (composables/useUploads.ts)
const {
  pendingByChat, pendingFiles, readyFiles, uploading, fileDropActive, uploadLimit, filesPerMessage, nextPendingKey,
  pendingList, releasePreview, removePending, onFilePick, onComposerPaste, onFileDragOver, onFileDragLeave,
  onFileDrop, pendingLabel, pendingPercent, uploadNote, abortUploads, attachServerFile,
} = useUploads({ activeId, outgoing, error, expireSession })
// Окно «Файл с сервера» (components/ServerFilesDialog.vue): прошлые вложения и папка учётки.
const serverFilesDialog = ref<{ open: () => Promise<void>; close: () => void } | null>(null)
const openServerFiles = () => serverFilesDialog.value?.open()
const fileInput = ref<HTMLInputElement | null>(null)
const draftsByChat = new Map<string, string>()
const projectRun = ref<ProjectRun | null>(null)
// ---------- Учётка и её права ----------
const currentUser = computed(() => session.value?.user ?? null)
const isAdmin = computed(() => currentUser.value?.role === 'admin')
const userPermissions = computed<Permissions | null>(() => currentUser.value?.permissions ?? null)
const canSeeUsage = computed(() => Boolean(isAdmin.value || userPermissions.value?.usage))
const canSeeServer = computed(() => Boolean(isAdmin.value || userPermissions.value?.server))
const dailyLimitNote = computed(() => {
  const limit = userPermissions.value?.dailyLimit ?? 0
  return limit > 0 && !isAdmin.value ? 'Лимит: ' + limit + ' ответов в сутки' : ''
})
const serverLock = ref<ServerLockInfo | null>(null)
// ---------- Режим, модель и глубина ---------- (composables/useChatSettings.ts)
const {
  selectedModel, selectedEffort, projectModes, projectMode, visibleModes, providerModelOptions, visibleBaseModels,
  visibleModels, loadProviderModels, visibleEfforts, projectAvailable, isServerProjectMode, projectNote,
  serverBusyNote, modelHint, restoreChatSettings, rememberChatSettings, loadSavedChoice,
} = useChatSettings({
  activeId, chats, assistant, userPermissions, serverLock, agentById: id => agentById(id), expireSession,
})
const activeProjectRun = computed(() => projectRun.value?.chatId === activeId.value ? projectRun.value : null)
const waitingApprovalChat = computed(() => {
  const run = projectRun.value
  return run && run.chatId !== activeId.value && run.approvals.length ? run.chatId : ''
})
const activeChat = computed(() => chats.value.find(chat => chat.id === activeId.value))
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
let assistantVersion = 0
let chatTitleVersion = 0
const renamedChatTitles = new Map<string, { title: string; version: number }>()
let copyTimer: ReturnType<typeof setTimeout> | undefined

function formatDate(value: string | number) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateFormatter.format(date)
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
  abortUploads()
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
  resetSend()
  outgoing.value = null
  serverRuns.value = []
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
  messages.value = []
  draft.value = ''
  draftsByChat.clear()
  searchQuery.value = ''
  expandedAgents.value = []
  error.value = ''
  assistant.value = null
  connectionDialog.value?.close()
  connectionSettings.value?.clear()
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
  const statusVersion = assistantVersion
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
    if (!assistant.value || statusVersion === assistantVersion) assistant.value = statusResponse
    void loadProviderModels()
    if (!activeId.value && chats.value[0]) await selectChat(chats.value[0].id)
  } catch (caught) {
    if (version === workspaceVersion && !expireSession(caught))
      error.value = errorText(caught, 'Не удалось загрузить рабочее пространство.')
  } finally {
    if (version === workspaceVersion) listLoading.value = false
  }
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
const instance = ref<InstanceStatus | null>(null)
const instanceBusy = ref<'' | 'check' | 'update' | 'domain'>('')
const instanceError = ref('')
const domainInput = ref('')
let instanceTimer: ReturnType<typeof setTimeout> | undefined
let instanceSeenVersion = ''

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

// ---------- Оформление: тема, размер шрифта, плотность (типы и темы — utils/prefs.ts) ----------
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

// ---------- Доступ: свой пароль и учётки — components/AccessSettings.vue ----------
const accessSettings = ref<{ open: () => void } | null>(null)
async function reloadSession() {
  session.value = await request<Session>('/api/auth/session')
}
// Самое заполненное окно лимитов — для значка на вкладке «Использование».
const headerLimit = computed(() => headerWindows.value.reduce<PlanWindow | null>(
  (top, item) => !top || item.percent > top.percent ? item : top, null))

function openSettings(tab: SettingsTab) {
  // Недоступная учётке вкладка — открываем первую доступную.
  settingsTab.value = settingsTabs.value.some(item => item.key === tab) ? tab : settingsTabs.value[0]?.key ?? 'access'
  if (!connectionDialog.value || connectionDialog.value.open) return
  connectionDialog.value.showModal()
  connectionSettings.value?.open()
  void refreshUsage()
  void refreshSystem()
  accessSettings.value?.open()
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
  if (connectionSettings.value?.saving) event.preventDefault()
}

// Статус из вкладки «Подключение» (ConnectionSettings.vue) — в шапку и список моделей.
function onConnectionStatus(status: ConnectionStatus) {
  assistantVersion++
  const provider = status.mode === 'claude' && status.provider ? new URL(status.provider.baseUrl).host : null
  assistant.value = { mode: status.mode, ready: status.ready, provider, defaultModel: status.provider?.model ?? assistant.value?.defaultModel }
  void loadProviderModels()
}

// После входа (components/LoginScreen.vue): сессия с данными учётки — от них зависят режимы, модели и вкладки.
async function afterLogin() {
  session.value = await request<Session>('/api/auth/session')
  void loadInstance()
  await Promise.all([loadAgents(), loadPrefs()])
  await loadWorkspace()
}

// После создания администратора (первый вход).
async function afterSetup() {
  session.value = await request<Session>('/api/auth/session')
  await Promise.all([loadAgents(), loadPrefs()])
  await loadWorkspace()
  void loadInstance()
  // Сразу показываем, где подключить Claude и указать домен.
  openSettings('connection')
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

// ---------- Ответы в фоне ---------- (composables/useSend.ts)

// ---------- Левое меню: список чатов, группы, поиск ---------- (composables/useChatList.ts)
const chatList = useChatList({
  chats, groups, collapsedGroups, chatMenu, sidebarOpen, sidebarCollapsed, error,
  nameDialog, workspaceVersion: () => workspaceVersion, expireSession, openConfirm,
})
const {
  toggleSidebar, searchQuery, closeChatMenu,
} = chatList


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


function chatIsBusy(id: string) {
  return outgoing.value?.chatId === id || Boolean(runOf(id))
}

// ---------- Чаты: перенос и удаление ----------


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


// ---------- Подтверждение опасных действий ----------

// Окно подтверждения — components/ConfirmDialog.vue (ошибки, «Выполняем…», игнор после выхода).
function openConfirm(state: ConfirmState) {
  confirmDialog.value?.open(state)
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

function openRenameChat(chatId?: unknown) {
  chatMenu.value = null
  const chat = typeof chatId === 'string' ? chats.value.find(item => item.id === chatId) : activeChat.value
  if (!chat) return
  const id = chat.id
  void renameDialog.value?.open({
    title: 'Переименовать чат',
    label: 'Название',
    hint: `До ${chatTitleLimit} символов.`,
    initial: chat.title,
    limit: chatTitleLimit,
    maxlength: 512,
    submitLabel: 'Сохранить',
    badRequestText: `Введите название в одну строку длиной до ${chatTitleLimit} символов.`,
    failText: 'Не удалось сохранить название. Попробуйте ещё раз.',
    save: name => saveChatTitle(id, name),
  })
}

async function saveChatTitle(id: string, newTitle: string) {
  const version = workspaceVersion
  const { chat } = await request<{ chat: Chat }>('/api/chats/' + encodeURIComponent(id), 'PATCH', { title: newTitle })
  if (version !== workspaceVersion) return
  renamedChatTitles.set(id, { title: chat.title, version: ++chatTitleVersion })
  chats.value = chats.value.map(current => current.id === id ? { ...current, title: chat.title } : current)
}

async function selectChat(id: string, focus = false) {
  if (activeId.value !== id) {
    if (!renameDialog.value?.busy) renameDialog.value?.close()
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

// ---------- Агенты (composables/useAgents.ts) ----------
const {
  agents, agentsOpen, agentDialog, agentModeLabel, agentById, expandedAgents, chatsOfAgent, isMainChat,
  toggleAgentChats, makeMainChat, loadAgents, openAgentEditor, onAgentSaved, askDeleteAgent, openAgent, startAgent,
} = useAgents({
  chats, chatMenu, error, createBusy, activeId, sidebarOpen, composer,
  workspaceVersion: () => workspaceVersion, expireSession, openConfirm, selectChat,
})

async function usePrompt(prompt: string) {
  if (!activeId.value) await createChat()
  if (!activeId.value) return
  draft.value = prompt
  await nextTick()
  composer.value?.focus()
}

// ---------- Облачные диски (rclone), только у главной учётки ----------
// Само окно (папки, сохранение, резервная копия) — components/CloudDialog.vue.
const cloudAllowed = computed(() => Boolean(currentUser.value?.primary))
const cloud = ref<CloudInfo | null>(null)
const cloudDialog = ref<CloudDialogApi | null>(null)

async function loadCloud() {
  if (!cloudAllowed.value) return
  try {
    cloud.value = await request('/api/cloud')
  } catch (caught) {
    if (!expireSession(caught)) cloud.value = { installed: false, version: null, remotes: [] }
  }
}

async function openCloud(purpose: CloudPurpose) {
  if (!cloud.value) await loadCloud()
  if (!cloud.value?.remotes.length) {
    openSettings('cloud')
    return
  }
  await cloudDialog.value?.open(purpose, cloud.value.remotes)
}

/** Приложить файл из облака к сообщению. Вызывает CloudDialog; вернуть текст — показать его ошибкой в окне. */
async function pickCloudEntry(entry: CloudEntry, cloudRemote: string): Promise<string | undefined> {
  const chatId = activeId.value
  if (!chatId) return
  const list = pendingList(chatId)
  if (list.length >= filesPerMessage) {
    return 'К одному сообщению можно приложить до 10 файлов.'
  }
  if (entry.size > uploadLimit) {
    return 'Файл больше 25 МБ: так его приложить нельзя.'
  }
  list.push({ key: nextPendingKey(), name: entry.name, size: entry.size, preview: '', status: 'uploading', error: '' })
  const pending = list[list.length - 1]!
  cloudDialog.value?.close()
  try {
    const { attachment } = await request<{ attachment: Attachment }>('/api/cloud/attach', 'POST', { chatId, remote: cloudRemote, path: entry.path })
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

// Кнопки «Открыть» и «Резервная копия базы» во вкладке настроек (компонент CloudSettings.vue).
function openCloudRemote(remote: string, path: string, kind: 'attach' | 'backup') {
  cloudDialog.value?.setLocation(remote, path)
  void openCloud({ kind })
}

// ---------- Слеш-команды ---------- (composables/useSlash.ts)
const { commandNotice, slashIndex, slashSuggestions, pickSuggestion, handleSlashKey, runSlashCommand } = useSlash({
  draft, error, activeId, draftsByChat, composer, outgoing, activeChat,
  visibleModels, visibleEfforts, visibleModes, selectedModel, selectedEffort, projectMode,
  projectAvailable, canSeeUsage, instance,
  expireSession, rememberChatSettings, createChat, stopReply: () => stopReply(), openSettings, loadInstance,
})

// ---------- Отправка и поток ответа, ответы в фоне ---------- (composables/useSend.ts)
const {
  stopBusy, runOf, trackRuns, sendToBackground, attachToRun, respondToApproval, sendMessage, stopReply,
  resetSend, abortStream,
} = useSend({
  session, chats, activeId, messages, draft, error, commandNotice, detailLoading, canSend, projectAvailable,
  projectMode, selectedModel, selectedEffort, readyFiles, pendingByChat, draftsByChat, outgoing, serverRuns,
  backgroundBusy, projectRun, activeProjectRun, serverLock, lastModel, lastTurnUsage,
  workspaceVersion: () => workspaceVersion, chatTitleVersion: () => chatTitleVersion,
  selectChat, replaceChatList, expireSession, refreshLimits, scrollToLatest, pendingList, releasePreview,
  isServerProjectMode, runSlashCommand,
})

function onComposerKey(event: KeyboardEvent) {
  if (handleSlashKey(event)) return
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
  loadSavedChoice()
  try {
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
  abortStream()
  if (copyTimer) clearTimeout(copyTimer)
  if (instanceTimer) clearTimeout(instanceTimer)
})

/* ---------- Браузер сервера: компонент BrowserWindow.vue ---------- */
const browserAllowed = computed(() => Boolean(currentUser.value?.primary))
const browserWindow = ref<{ open: () => Promise<void>; close: () => void } | null>(null)

// ---------- Левое меню (components/ChatSidebar.vue): всё, что ему нужно, одним объектом ----------
const sidebarCtx: SidebarContext = {
  ...chatList,
  chats, groups, collapsedGroups, chatMenu, sidebarOpen, activeId,
  createBusy, listLoading, instance, currentUser, serverLock, outgoing,
  browserAllowed, browserWindow, agents, agentsOpen, expandedAgents, selectChat,
  createChat, formatDate, openAgent, startAgent, openAgentEditor, askDeleteAgent,
  chatsOfAgent, toggleAgentChats, makeMainChat, agentModeLabel, agentById, isMainChat,
  runOf, openRenameChat, chatIsBusy, askDeleteChat, openSettings, openConnectionSettings,
  signOut,
}

// ---------- Поле ввода (components/ChatComposer.vue): всё, что ему нужно, одним объектом ----------
const composerCtx: ComposerContext = {
  commandNotice, slashSuggestions, slashIndex, pickSuggestion, sendMessage, pendingFiles, pendingLabel,
  pendingPercent, uploadNote, outgoing, removePending, composer, draft, messageLimit, waitingApprovalChat, onComposerKey,
  onComposerPaste, fileInput, onFilePick, filesPerMessage, cloudAllowed, openCloud, openServerFiles, projectAvailable,
  projectMode, projectNote, rememberChatSettings, visibleModes, selectedModel, modelHint, visibleBaseModels,
  providerModelOptions, assistant, selectedEffort, visibleEfforts, activeId, backgroundBusy, stopBusy,
  sendToBackground, stopReply, canSend, selectChat, uploading, serverBusyNote, dailyLimitNote,
}
</script>

<template>
  <LoginScreen
    v-if="sessionLoading || !session?.authenticated"
    v-model:error="loginError"
    :loading="sessionLoading"
    :session="session"
    :after-login="afterLogin"
    :after-setup="afterSetup"
    @retry="loadSession"
  />

  <div v-else class="workspace" :class="{ 'sidebar-collapsed': sidebarCollapsed }" @keydown.esc="sidebarOpen = false">
    <button v-if="sidebarOpen" class="sidebar-overlay" type="button" aria-label="Закрыть список чатов" @click="sidebarOpen = false"></button>
    <ChatSidebar :ctx="sidebarCtx" />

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
        <ChatMessages
          v-else
          :messages="messages"
          :outgoing="activeOutgoing"
          :show-user="showOutgoingUser"
          :run="activeProjectRun"
          :cloud="cloudAllowed"
          :copied="copyLabel"
          @copy="copyMessage"
          @approve="respondToApproval"
          @cloud-save="file => openCloud({ kind: 'save', attachmentId: file.id, name: file.name })"
        />
      </div>

      <ChatComposer v-if="activeId" :ctx="composerCtx" />
    </main>

    <NameDialog ref="renameDialog" prefix="rename" @expired="expireSession" />

    <NameDialog ref="nameDialog" prefix="name" @expired="expireSession" />

    <CloudDialog ref="cloudDialog" :attach="pickCloudEntry" @expired="expireSession" />
    <ServerFilesDialog ref="serverFilesDialog" :attach="attachServerFile" @expired="expireSession" />

    <AgentDialog
      ref="agentDialog"
      :modes="visibleModes"
      :models="visibleModels"
      :efforts="visibleEfforts"
      @saved="onAgentSaved"
      @expired="expireSession"
    />

    <ConfirmDialog ref="confirmDialog" @expired="expireSession" />

    <BrowserWindow v-if="browserAllowed" ref="browserWindow" @expired="expireSession" />


    <dialog
      ref="connectionDialog"
      class="connection-dialog settings-dialog"
      aria-labelledby="connection-title"
      @close="connectionSettings?.clear()"
      @cancel="cancelConnectionSettings"
      @keydown.esc.stop
    >
      <header class="connection-header">
        <h2 id="connection-title">Настройки</h2>
        <button
          type="button"
          class="connection-close"
          aria-label="Закрыть настройки"
          :disabled="connectionSettings?.saving"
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
      <ConnectionSettings
        v-show="settingsTab === 'connection'"
        ref="connectionSettings"
        :is-admin="isAdmin"
        @status="onConnectionStatus"
        @expired="expireSession"
      />

      <UsageSettings v-show="settingsTab === 'usage'" :report="usageReport" :busy="usageBusy" :error="usageError" @refresh="refreshUsageFresh" />

      <ServerSettings v-show="settingsTab === 'server'" :info="systemInfo" :busy="systemBusy" :error="systemError" @refresh="refreshSystem" />

      <UpdateSettings
        v-if="currentUser?.primary || instance?.update"
        v-show="settingsTab === 'updates'"
        v-model:domain="domainInput"
        :instance="instance"
        :busy="instanceBusy"
        :error="instanceError"
        :restarted="instanceRestarted"
        @check="checkInstanceUpdates"
        @update="startInstanceUpdate"
        @domain="changeDomain"
      />

      <CloudSettings
        v-if="cloudAllowed"
        v-show="settingsTab === 'cloud'"
        :cloud="cloud"
        :reload="loadCloud"
        @expired="expireSession"
        @confirm="openConfirm"
        @open="openCloudRemote"
        @browser-open="browserWindow?.open()"
        @browser-close="browserWindow?.close()"
      />

      <LookSettings v-show="settingsTab === 'look'" :prefs="prefs" :error="prefsError" @update="updatePrefs" />

      <AccessSettings
        ref="accessSettings"
        v-show="settingsTab === 'access'"
        :current-user="currentUser"
        :instance="instance"
        :is-admin="isAdmin"
        :reload-session="reloadSession"
        @expired="expireSession"
        @confirm="openConfirm"
      />
    </dialog>
  </div>
</template>

<style src="./assets/workspace.css"></style>

<style scoped>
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
.connection-copy, .connection-error { margin: 0; color: var(--muted); font-size: .85rem; line-height: 1.5; }
.connection-error { color: var(--danger-ink); }
.connection-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.connection-refresh { border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
.connection-refresh:hover:not(:disabled), .connection-close:hover:not(:disabled) { background: var(--soft); }
@media (max-width: 560px) {
  .rename-caption { display: none; }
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
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
.settings-dialog .connection-close { width: 32px; height: 32px; font-size: 1.15rem; }
@media (max-width: 560px) {
  .settings-dialog { height: calc(100dvh - 16px); width: calc(100vw - 16px); }
  .settings-dialog .connection-header { padding: 12px 14px 8px; }
  .settings-tabs { padding: 0 8px; }
  .settings-dialog .connection-form, .settings-dialog .system-info { padding: 14px; }
}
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
@media (max-width: 730px) {
  .connection-dialog.browser-dialog { width: 100vw; height: 100dvh; margin: 0; border: 0; border-radius: 0; resize: none; }
}
</style>
