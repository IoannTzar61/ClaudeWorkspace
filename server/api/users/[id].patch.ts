import { createError, defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireAdmin } from '../../utils/auth'
import { stopRunsOfUser } from '../../utils/active-runs'
import { updateUser } from '../../utils/users'

// Тело: любые из { displayName, role, permissions, disabled, password }.
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireAdmin(event)
  const body = await readWorkspaceJson(event, 8192)
  const { user: actor } = requireAdmin(event)
  const id = getRouterParam(event, 'id') ?? ''
  if (!/^[a-f0-9-]{36}$/.test(id)) throw createError({ statusCode: 404, message: 'Учётная запись не найдена.' })
  const input = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const user = await updateUser(id, actor.id, input)
  // Отключённая учётка не должна продолжать работу, даже если ответ уже идёт.
  if (user.disabled) stopRunsOfUser(user.id)
  return { user }
})
