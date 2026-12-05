import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../utils/auth'
import { chatDetail } from '../../../utils/chats'

export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  return chatDetail(user.id, getRouterParam(event, 'id'))
})
