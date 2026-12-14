import type { ComputedRef, Ref } from 'vue'
import type { useChatList, ChatGroup, ChatMenu } from '~/composables/useChatList'
import type { AccessMode, WorkspaceUser } from '~/utils/access'
import type { Agent } from '~/utils/agents'
import type { Chat, RunInfo, ServerLockInfo } from '~/utils/chat'
import type { InstanceStatus } from '~/utils/instance'

/** Всё, что нужно левому меню из app.vue. Ссылки (ref) общие: меню меняет те же данные, что и app.vue. */
export type SidebarContext = ReturnType<typeof useChatList<Chat>> & {
  chats: Ref<Chat[]>
  groups: Ref<ChatGroup[]>
  collapsedGroups: Ref<string[]>
  chatMenu: Ref<ChatMenu | null>
  sidebarOpen: Ref<boolean>
  activeId: Ref<string>
  createBusy: Ref<boolean>
  listLoading: Ref<boolean>
  instance: Ref<InstanceStatus | null>
  currentUser: ComputedRef<WorkspaceUser | null>
  serverLock: Ref<ServerLockInfo | null>
  outgoing: Ref<{ chatId: string; background?: boolean } | null>
  browserAllowed: ComputedRef<boolean>
  browserWindow: Ref<{ open: () => Promise<void>; close: () => void } | null>
  agents: Ref<Agent[]>
  agentsOpen: Ref<boolean>
  expandedAgents: Ref<string[]>
  selectChat: (id: string, focus?: boolean) => unknown
  createChat: (groupId?: unknown) => unknown
  formatDate: (value: string | number) => string
  openAgent: (agent: Agent) => unknown
  startAgent: (agent: Agent) => unknown
  openAgentEditor: (agent?: Agent, copy?: boolean) => void
  askDeleteAgent: (agent: Agent) => void
  chatsOfAgent: (agent: Agent) => Chat[]
  toggleAgentChats: (id: string) => void
  makeMainChat: (agentId: string, chatId: string) => unknown
  agentModeLabel: (mode: AccessMode) => string
  agentById: (id: string | null | undefined) => Agent | undefined
  isMainChat: (chat: Chat) => boolean
  runOf: (chatId: string) => RunInfo | undefined
  openRenameChat: (chatId?: unknown) => void
  chatIsBusy: (id: string) => boolean
  askDeleteChat: (chatId: string) => void
  openSettings: (tab: 'updates') => void
  openConnectionSettings: () => void
  signOut: () => unknown
}
