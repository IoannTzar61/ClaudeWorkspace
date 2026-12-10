import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../utils/auth'
import { requireUpdater, startUpdate } from '../../utils/instance'

export default defineEventHandler(async (event) => {
  requireUpdater(event)
  assertSameOrigin(event)
  const body = await readWorkspaceJson(event, 1024) as { tag?: unknown } | null
  // Сессию проверяем ещё раз: право могли отозвать, пока приходило тело запроса.
  requireUpdater(event)
  await startUpdate(body?.tag)
  return { started: true }
})
