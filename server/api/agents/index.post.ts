import { defineEventHandler, setResponseStatus } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../../utils/auth'
import { createAgent } from '../../utils/agents'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireUser(event)
  const body = await readWorkspaceJson(event, 32 * 1024)
  // Сессию проверяем после чтения тела: её могли закрыть, пока оно приходило.
  const agent = createAgent(requireUser(event).user, body)
  setResponseStatus(event, 201)
  return { agent }
})
