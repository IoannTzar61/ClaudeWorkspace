import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/auth'
import { sendRunToBackground } from '../../../utils/active-runs'

// Перевести идущий ответ в фон: он доработает на сервере, даже если закрыть вкладку или выключить ПК.
export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  const id = getRouterParam(event, 'id') ?? ''
  const background = id.length > 0 && id.length <= 100 && sendRunToBackground(id, user.id)
  return { background }
})
