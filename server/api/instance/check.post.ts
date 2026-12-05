import { defineEventHandler } from 'h3'
import { assertSameOrigin } from '../../utils/auth'
import { checkUpdates, requirePrimary } from '../../utils/instance'

export default defineEventHandler(async (event) => {
  requirePrimary(event)
  assertSameOrigin(event)
  return { ...(await checkUpdates()), manage: true }
})
