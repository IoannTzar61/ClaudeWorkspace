import { createError, defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../../../utils/auth'
import { moveChat, pinChat, renameChat, saveChatSettings } from '../../../utils/chats'

// Тело: { title } — переименовать, { groupId } — перенести в группу (null — «Без группы»),
// { pinned } — закрепить, { settings } — запомнить режим, модель и глубину чата.
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireUser(event)
  const body = await readWorkspaceJson(event, 4096)
  const { user } = requireUser(event)
  const id = getRouterParam(event, 'id')
  if (body && typeof body === 'object' && 'groupId' in body) {
    return { chat: moveChat(user.id, id, body.groupId) }
  }
  if (body && typeof body === 'object' && 'title' in body) {
    return { chat: renameChat(user.id, id, body.title) }
  }
  if (body && typeof body === 'object' && 'pinned' in body) {
    return { chat: pinChat(user.id, id, body.pinned) }
  }
  if (body && typeof body === 'object' && 'settings' in body) {
    return { chat: saveChatSettings(user.id, id, body.settings) }
  }
  throw createError({ statusCode: 400, message: 'Нечего изменять.' })
})
