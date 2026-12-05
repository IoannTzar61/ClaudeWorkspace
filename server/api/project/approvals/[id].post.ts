import { defineEventHandler, getRouterParam, sendNoContent } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../../../utils/auth'
import { decideProjectApproval } from '../../../utils/project-approval'

// Ответить на запрос подтверждения может любая сессия той же учётки:
// ответ мог уйти в фон, а подтверждать его — уже с другого устройства.
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireUser(event)
  const decision = await readWorkspaceJson(event, 128)
  decideProjectApproval(getRouterParam(event, 'id'), requireUser(event).user.id, decision)
  return sendNoContent(event)
})
