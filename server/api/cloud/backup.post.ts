import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../utils/auth'
import { backupDatabase, requireCloudUser } from '../../utils/cloud'

// Резервная копия базы панели (чаты, учётки, агенты) в облако: { remote, folder }.
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireCloudUser(event)
  const body = await readWorkspaceJson(event, 4 * 1024) as Record<string, unknown> | null
  requireCloudUser(event)
  return backupDatabase(body?.remote, body?.folder)
})
