import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../../utils/auth'
import { renameGroup } from '../../utils/chats'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireUser(event)
  const body = await readWorkspaceJson(event, 4096)
  const { user } = requireUser(event)
  const name = body && typeof body === 'object' && 'name' in body ? body.name : undefined
  return { group: renameGroup(user.id, getRouterParam(event, 'id'), name) }
})
