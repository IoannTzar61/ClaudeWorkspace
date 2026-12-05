import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/auth'
import { findAgent } from '../../../utils/agents'
import { openAgentChat } from '../../../utils/chats'

// Клик по агенту: вернуть его основной чат (при первом обращении — создать).
export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  return { chat: openAgentChat(user.id, findAgent(user.id, getRouterParam(event, 'id'))) }
})
