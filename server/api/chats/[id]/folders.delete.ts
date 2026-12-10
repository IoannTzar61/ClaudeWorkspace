import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/auth'
import { findChat } from '../../../utils/chats'
import { resetChatFolders } from '../../../utils/folders'

/** /folders reset: отозвать доступ ко всем папкам этого чата. Действует сразу, даже посреди ответа. */
export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  const chat = findChat(user.id, getRouterParam(event, 'id'))
  resetChatFolders(chat.id)
  return { reset: true }
})
