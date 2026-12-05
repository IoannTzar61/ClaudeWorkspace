import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/auth'
import { stopRun } from '../../../utils/active-runs'

// Остановить ответ можно из любой сессии той же учётки (например, с телефона).
export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  const id = getRouterParam(event, 'id') ?? ''
  const stopped = id.length > 0 && id.length <= 100 && stopRun(id, user.id)
  setResponseStatus(event, 200)
  return { stopped }
})
