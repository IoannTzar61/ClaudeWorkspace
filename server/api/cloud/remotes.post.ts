import { defineEventHandler, setResponseStatus } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../utils/auth'
import { addRemote, requireCloudUser } from '../../utils/cloud'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireCloudUser(event)
  const body = await readWorkspaceJson(event, 16 * 1024)
  requireCloudUser(event)
  const remote = await addRemote(body)
  setResponseStatus(event, 201)
  return { remote }
})
