import { createError, defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/auth'
import { hasRun } from '../../../utils/active-runs'
import { deleteChat } from '../../../utils/chats'

export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  const id = getRouterParam(event, 'id') ?? ''
  if (hasRun(id)) {
    throw createError({ statusCode: 409, message: 'В этом чате идёт ответ. Остановите его и повторите удаление.' })
  }
  deleteChat(user.id, id)
  return { deleted: true }
})
