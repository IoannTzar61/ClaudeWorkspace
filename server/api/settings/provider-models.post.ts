import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireAdmin } from '../../utils/auth'
import { fetchProviderModels, providerTarget } from '../../utils/provider-models'

/** «Загрузить модели» в форме настроек: из полей формы или по сохранённым настройкам. */
export default defineEventHandler(async (event) => {
  requireAdmin(event)
  assertSameOrigin(event)
  const body = await readWorkspaceJson(event, 4096)
  requireAdmin(event)
  const target = providerTarget(body)
  const fresh = Boolean(body && typeof body === 'object' && (body as Record<string, unknown>).fresh)
  return { models: await fetchProviderModels(target, fresh) }
})
