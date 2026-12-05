import { defineEventHandler, getQuery } from 'h3'
import { requireUser } from '../../utils/auth'
import { searchChats } from '../../utils/chats'

export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  return { results: searchChats(user.id, getQuery(event).q) }
})
