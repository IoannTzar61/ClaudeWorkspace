import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../../utils/auth'
import { updateAgent } from '../../utils/agents'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireUser(event)
  const body = await readWorkspaceJson(event, 32 * 1024)
  return { agent: updateAgent(requireUser(event).user, getRouterParam(event, 'id'), body) }
})
