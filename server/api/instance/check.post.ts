import { defineEventHandler } from 'h3'
import { assertSameOrigin } from '../../utils/auth'
import { checkUpdates, instanceView, requireUpdater } from '../../utils/instance'

export default defineEventHandler(async (event) => {
  const { user } = requireUpdater(event)
  assertSameOrigin(event)
  await checkUpdates()
  return instanceView(user)
})
