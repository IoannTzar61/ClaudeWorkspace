import { defineEventHandler, setResponseStatus } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireAdmin } from '../../utils/auth'
import { createUser } from '../../utils/users'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireAdmin(event)
  const body = await readWorkspaceJson(event, 8192)
  const { user: actor } = requireAdmin(event)
  const user = await createUser(body && typeof body === 'object' ? body as Record<string, unknown> : {}, actor.primary)
  setResponseStatus(event, 201)
  return { user }
})
