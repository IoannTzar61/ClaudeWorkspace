import { defineEventHandler, setResponseStatus } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../../utils/auth'
import { createGroup } from '../../utils/chats'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireUser(event)
  const body = await readWorkspaceJson(event, 4096)
  const { user } = requireUser(event)
  const name = body && typeof body === 'object' && 'name' in body ? body.name : undefined
  const group = createGroup(user.id, name)
  setResponseStatus(event, 201)
  return { group }
})
