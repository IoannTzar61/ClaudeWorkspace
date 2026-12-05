import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { assertSameOrigin } from '../../../utils/auth'
import { removeRemote, requireCloudUser } from '../../../utils/cloud'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireCloudUser(event)
  await removeRemote(getRouterParam(event, 'name'))
  setResponseStatus(event, 204)
  return null
})
