import { defineEventHandler, getQuery, setResponseStatus } from 'h3'
import { assertSameOrigin, requireUser } from '../../utils/auth'
import { createChat } from '../../utils/chats'
import { findAgent } from '../../utils/agents'

// Необязательный ?group=<id> создаёт чат сразу в группе, ?agent=<id> — чат агента.
export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  const query = getQuery(event)
  const agent = typeof query.agent === 'string' && query.agent ? findAgent(user.id, query.agent) : undefined
  const chat = createChat(user.id, typeof query.group === 'string' ? query.group : undefined, agent)
  setResponseStatus(event, 201)
  return { chat }
})
