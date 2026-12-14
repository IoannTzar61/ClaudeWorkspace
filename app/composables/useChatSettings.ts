// Режим, модель и глубина: варианты, доступные учётке, выбор у каждого чата, модели совместимого сервиса,
// подсказки под полем ввода (вынесено из app.vue в 0.9.7, шаг 1.2e). serverLock остаётся в app.vue — его
// обновляет список чатов, здесь он нужен только для предупреждения «Сервер занят».
import { computed, reactive, ref, watch } from 'vue'
import { request } from '~/utils/api'
import { modeLabels, type AccessMode, type AccessModel, type Permissions } from '~/utils/access'
import type { Agent, EffortChoice, ModelChoice } from '~/utils/agents'
import type { Chat, ChatSettings, ServerLockInfo } from '~/utils/chat'
import type { AssistantStatus } from '~/utils/connection'
import type { ProjectMode } from '~/utils/composer'

type Get<T> = { readonly value: T }

export type ProviderModel = { id: string; label: string; claude: boolean }

/** Что берётся из app.vue. Имена совпадают с именами в app.vue. */
export type ChatSettingsContext = {
  activeId: Get<string>
  chats: Get<Chat[]>
  assistant: Get<AssistantStatus | null>
  userPermissions: Get<Permissions | null>
  serverLock: Get<ServerLockInfo | null>
  /** useAgents вызывается в app.vue ниже — поэтому функция, а не значение. */
  agentById: (id: string | null | undefined) => Agent | undefined
  expireSession: (caught: unknown) => unknown
}

export function useChatSettings(ctx: ChatSettingsContext) {
  const { activeId, chats, assistant, userPermissions, serverLock, agentById, expireSession } = ctx

  /** '' — авто, алиас Claude или m:<id> — модель совместимого сервиса. */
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

  const projectModes = reactive(new Map<string, ProjectMode>())
  const projectMode = computed<ProjectMode | ''>({
    get: () => projectModes.get(activeId.value) ?? '',
    set: (mode) => {
      if (mode) projectModes.set(activeId.value, mode)
      else projectModes.delete(activeId.value)
    },
  })

  // modeLabels — utils/access.ts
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

  /** Режим, модель и глубина агента — для выбранного чата. Недоступное учётке отсеет общий watch выше. */
  function applyAgentSettings(chatId: string, agent: Agent) {
    if (agent.mode === 'chat') projectModes.delete(chatId)
    else projectModes.set(chatId, agent.mode as ProjectMode)
    selectedModel.value = agent.model
    selectedEffort.value = agent.effort
  }

  /** Вызывается из onMounted в app.vue. */
  function loadSavedChoice() {
    // Восстанавливаем выбор модели и уровня вовлечённости из прошлого визита.
    try {
      const model = localStorage.getItem('cw-model') as ModelChoice | null
      if (model !== null && (modelOptions.some(option => option.value === model) || /^m:[\w.:/@+-]{1,120}$/.test(model))) selectedModel.value = model
      const effort = localStorage.getItem('cw-effort') as EffortChoice | null
      if (effort && effortOptions.some(option => option.value === effort)) selectedEffort.value = effort
    } catch { /* localStorage недоступен — используем значения по умолчанию */ }
  }
  watch(selectedModel, (value) => { try { localStorage.setItem('cw-model', value) } catch { /* ignore */ } })
  watch(selectedEffort, (value) => { try { localStorage.setItem('cw-effort', value) } catch { /* ignore */ } })

  return {
    selectedModel, selectedEffort, projectModes, projectMode, visibleModes, providerModelOptions, visibleBaseModels,
    visibleModels, loadProviderModels, visibleEfforts, projectAvailable, isServerProjectMode, projectNote,
    serverBusyNote, modelHint, restoreChatSettings, rememberChatSettings, loadSavedChoice,
  }
}
