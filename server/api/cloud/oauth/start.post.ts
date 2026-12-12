import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../../utils/auth'
import { requireCloudUser } from '../../../utils/cloud'
import { startOAuth } from '../../../utils/cloud-oauth'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireCloudUser(event)
  const body = await readWorkspaceJson(event, 4 * 1024)
  requireCloudUser(event)
  return { job: await startOAuth(body) }
})
