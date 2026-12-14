// Агенты в левом меню (вынесено из app.vue в 0.9.7, шаг 1.2e): список, чаты под агентом, основной чат,
// открыть/запустить агента, окно агента, удаление. Общие данные (чаты, открытое меню, ошибка) остаются
// в app.vue и приходят сюда через контекст. Режим, модель и глубина агента для чата (applyAgentSettings)
// остались в app.vue — это настройки чата.
import { nextTick, ref } from 'vue'
import { errorText, request } from '~/utils/api'
import { modeLabels, type AccessMode } from '~/utils/access'
import type { Agent } from '~/utils/agents'
import type { ConfirmState } from '~/utils/confirm'

type Value<T> = { value: T }
type Get<T> = { readonly value: T }

/** Что нужно агентам от чата; в app.vue это полный тип Chat. */
export type AgentChat = { id: string; agentId?: string | null }

/** Что агенты берут из app.vue. Имена совпадают с именами в app.vue. */
export type AgentsContext<C extends AgentChat> = {
  chats: Value<C[]>
  chatMenu: Value<unknown>
  error: Value<string>
  createBusy: Value<boolean>
  activeId: Get<string>
  sidebarOpen: Value<boolean>
  composer: Get<HTMLTextAreaElement | null>
  /** В app.vue — число, растёт при выходе; результат запроса после выхода не применяется. */
  workspaceVersion: () => number
  expireSession: (caught: unknown) => boolean
  openConfirm: (state: ConfirmState) => void
  selectChat: (id: string, focus?: boolean) => Promise<void>
}

export function useAgents<C extends AgentChat>(ctx: AgentsContext<C>) {
  const {
    chats, chatMenu, error, createBusy, activeId, sidebarOpen, composer,
    workspaceVersion, expireSession, openConfirm, selectChat,
  } = ctx

  // ---------- Агенты: сохранённые пресеты, у каждого основной чат и по желанию дополнительные ----------
  const agents = ref<Agent[]>([])
  const agentsOpen = ref(true)
  // Окно агента — components/AgentDialog.vue (форма, «Сохраняем…», ошибки).
  const agentDialog = ref<{ open: (agent?: Agent, copy?: boolean) => void; close: () => void } | null>(null)
  const agentModeLabel = (mode: AccessMode) => modeLabels[mode] ?? mode
  const agentById = (id: string | null | undefined) => (id ? agents.value.find(agent => agent.id === id) : undefined)

  // Список чатов под агентом: основной первым, затем по свежести.
  const expandedAgents = ref<string[]>([])
  const chatsOfAgent = (agent: Agent) => chats.value.filter(chat => chat.agentId === agent.id)
    .sort((a, b) => Number(b.id === agent.mainChatId) - Number(a.id === agent.mainChatId))
  const isMainChat = (chat: C) => agentById(chat.agentId)?.mainChatId === chat.id

  function toggleAgentChats(id: string) {
    expandedAgents.value = expandedAgents.value.includes(id)
      ? expandedAgents.value.filter(item => item !== id)
      : [...expandedAgents.value, id]
  }

  async function makeMainChat(agentId: string, chatId: string) {
    chatMenu.value = null
    const version = workspaceVersion()
    try {
      const { agent } = await request<{ agent: Agent }>('/api/agents/' + encodeURIComponent(agentId) + '/main', 'PUT', { chatId })
      if (version === workspaceVersion()) agents.value = agents.value.map(item => item.id === agent.id ? agent : item)
    } catch (caught) {
      if (version === workspaceVersion() && !expireSession(caught)) error.value = errorText(caught, 'Не удалось сменить основной чат.')
    }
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
    agentDialog.value?.open(agent, copy)
  }

  function onAgentSaved(agent: Agent) {
    agents.value = [...agents.value.filter(item => item.id !== agent.id), agent]
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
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

  /** Клик по агенту: открыть его основной чат. */
  async function openAgent(agent: Agent) {
    if (createBusy.value) return
    chatMenu.value = null
    const version = workspaceVersion()
    createBusy.value = true
    error.value = ''
    try {
      const { chat } = await request<{ chat: C }>('/api/agents/' + encodeURIComponent(agent.id) + '/open', 'POST')
      if (version !== workspaceVersion()) return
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
      if (version === workspaceVersion() && !expireSession(caught))
        error.value = errorText(caught, 'Не удалось открыть чат агента.')
    } finally {
      if (version === workspaceVersion()) createBusy.value = false
    }
  }

  /** Пункт меню «⋯»: дополнительный чат с агентом под отдельную задачу. */
  async function startAgent(agent: Agent) {
    if (createBusy.value) return
    chatMenu.value = null
    const version = workspaceVersion()
    createBusy.value = true
    error.value = ''
    try {
      const { chat } = await request<{ chat: C }>('/api/chats?agent=' + encodeURIComponent(agent.id), 'POST')
      if (version !== workspaceVersion()) return
      chats.value = [chat, ...chats.value]
      if (!expandedAgents.value.includes(agent.id)) expandedAgents.value = [...expandedAgents.value, agent.id]
      await selectChat(chat.id, true)
    } catch (caught) {
      if (version === workspaceVersion() && !expireSession(caught))
        error.value = errorText(caught, 'Не удалось запустить агента.')
    } finally {
      if (version === workspaceVersion()) createBusy.value = false
    }
  }

  return {
    agents, agentsOpen, agentDialog, agentModeLabel, agentById, expandedAgents, chatsOfAgent, isMainChat,
    toggleAgentChats, makeMainChat, loadAgents, openAgentEditor, onAgentSaved, askDeleteAgent, openAgent, startAgent,
  }
}
