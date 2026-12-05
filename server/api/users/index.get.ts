import { defineEventHandler } from 'h3'
import { requireAdmin } from '../../utils/auth'
import { answersToday, listUsers } from '../../utils/users'

export default defineEventHandler((event) => {
  requireAdmin(event)
  return { users: listUsers().map(user => ({ ...user, answersToday: answersToday(user.id) })) }
})
