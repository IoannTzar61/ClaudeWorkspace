import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../utils/auth'
import { requirePrimary, startDomainChange } from '../../utils/instance'

export default defineEventHandler(async (event) => {
  requirePrimary(event)
  assertSameOrigin(event)
  const body = await readWorkspaceJson(event, 1024) as { domain?: unknown } | null
  await startDomainChange(body?.domain)
  return { started: true }
})
