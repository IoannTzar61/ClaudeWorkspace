import { defineEventHandler } from 'h3'
import { requireUser } from '../utils/auth'
import { configuredProviderModels } from '../utils/provider-models'
import { allModels } from '../utils/users'

/**
 * Модели совместимого сервиса для выбора в чате (0.9.4).
 * Учёткам с ограниченным списком моделей сервис недоступен: у его моделей нет отдельных прав.
 */
export default defineEventHandler(async (event) => {
  const { user } = requireUser(event)
  const { provider, models } = await configuredProviderModels()
  const allowed = user.permissions.models.length >= allModels.length
  return { provider, models: allowed ? models : [] }
})
