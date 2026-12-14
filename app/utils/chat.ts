import type { AccessMode } from '~/utils/access'
import type { EffortChoice, ModelChoice } from '~/utils/agents'

export type Chat = {
  id: string
  title: string
  updatedAt: string | number
  groupId?: string | null
  serverAccess?: boolean
  agentId?: string | null
  pinned?: boolean
  settings?: ChatSettings | null
}
export type ChatSettings = { mode: AccessMode; model: ModelChoice; effort: EffortChoice }

/** Кто держит монопольный доступ к серверу: chatId — свой чат, null — чужая учётка. */
export type ServerLockInfo = { chatId: string | null; mode: string; since: string }
/** Ответ, который сейчас идёт на сервере (в том числе в фоне, без открытой вкладки). */
export type RunInfo = { chatId: string; mode: string; since: string; background: boolean; awaitingApproval: boolean }
