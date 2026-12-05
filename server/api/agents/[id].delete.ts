import { defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { assertSameOrigin, requireUser } from '../../utils/auth'
import { deleteAgent } from '../../utils/agents'

export default defineEventHandler((event) => {
  assertSameOrigin(event)
  deleteAgent(requireUser(event).user.id, getRouterParam(event, 'id'))
  setResponseStatus(event, 204)
  return null
})
