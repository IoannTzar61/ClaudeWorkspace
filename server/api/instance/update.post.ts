import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../utils/auth'
import { requirePrimary, startUpdate } from '../../utils/instance'

export default defineEventHandler(async (event) => {
  requirePrimary(event)
  assertSameOrigin(event)
  const body = await readWorkspaceJson(event, 1024) as { tag?: unknown } | null
  await startUpdate(body?.tag)
  return { started: true }
})
