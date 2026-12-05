import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../utils/auth'
import { deletePendingUpload } from '../../utils/attachments'

// Убирает файл, который приложили, но ещё не отправили.
export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  deletePendingUpload(user.id, getRouterParam(event, 'id'))
  return { deleted: true }
})
