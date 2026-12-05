import { createError, defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireAdmin } from '../../utils/auth'
import { runningChats } from '../../utils/active-runs'
import { deleteUser } from '../../utils/users'

export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user: actor } = requireAdmin(event)
  const id = getRouterParam(event, 'id') ?? ''
  if (!/^[a-f0-9-]{36}$/.test(id)) throw createError({ statusCode: 404, message: 'Учётная запись не найдена.' })
  if (runningChats(id).length) {
    throw createError({ statusCode: 409, message: 'У этой учётки идёт ответ Claude. Отключите её, дождитесь остановки и удалите.' })
  }
  deleteUser(id, actor.id)
  return { deleted: true }
})
