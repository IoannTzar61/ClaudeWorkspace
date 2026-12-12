import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../../utils/auth'
import { requireCloudUser } from '../../../utils/cloud'
import { cancelOAuth } from '../../../utils/cloud-oauth'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireCloudUser(event)
  const body = await readWorkspaceJson(event, 1024) as { id?: unknown } | null
  requireCloudUser(event)
  return { job: await cancelOAuth(body?.id) }
})
