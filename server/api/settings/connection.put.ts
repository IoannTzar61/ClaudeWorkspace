import { defineEventHandler } from 'h3'
import { connectionStatus } from '../../utils/assistant'
import { assertSameOrigin, readWorkspaceJson, requireAdmin } from '../../utils/auth'
import { saveConnectionSettings } from '../../utils/connection-settings'

export default defineEventHandler(async event => {
  requireAdmin(event)
  assertSameOrigin(event)
  const settings = await readWorkspaceJson(event, 4096)
  // A session can expire or be revoked while the body is arriving.
  requireAdmin(event)
  saveConnectionSettings(settings)
  return connectionStatus()
})
