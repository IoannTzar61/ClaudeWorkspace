import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../utils/auth'
import { deleteGroup } from '../../utils/chats'

// Чаты группы не удаляются, а переходят в «Без группы».
export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  deleteGroup(user.id, getRouterParam(event, 'id'))
  return { deleted: true }
})
