import { defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../../../utils/auth'
import { setMainChat } from '../../../utils/agents'

// Тело: { chatId } — сделать этот чат основным для агента.
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireUser(event)
  const body = await readWorkspaceJson(event, 4096)
  const { user } = requireUser(event)
  const chatId = body && typeof body === 'object' ? (body as Record<string, unknown>).chatId : undefined
  return { agent: setMainChat(user.id, getRouterParam(event, 'id'), chatId) }
})
