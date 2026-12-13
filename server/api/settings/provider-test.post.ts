import { createError, defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireAdmin } from '../../utils/auth'
import { providerModelIdPattern } from '../../utils/connection-settings'
import { providerTarget, testProvider } from '../../utils/provider-models'

/** «Проверить подключение»: один короткий запрос к сервису (сотни токенов). */
export default defineEventHandler(async (event) => {
  requireAdmin(event)
  assertSameOrigin(event)
  const body = await readWorkspaceJson(event, 4096)
  requireAdmin(event)
  const target = providerTarget(body)
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const model = typeof record.model === 'string' ? record.model.trim() : ''
  if (!providerModelIdPattern.test(model)) throw createError({ statusCode: 400, message: 'Выберите модель для проверки.' })
  return testProvider({ ...target, model })
})
