import { defineEventHandler } from 'h3'
import { connectionStatus } from '../../utils/assistant'
import { requireAdmin } from '../../utils/auth'

export default defineEventHandler(event => {
  requireAdmin(event)
  return connectionStatus()
})
