import { defineEventHandler } from 'h3'
import { requireSession } from '../utils/auth'
import { assistantStatus } from '../utils/assistant'

export default defineEventHandler(async (event) => {
  await requireSession(event)
  return assistantStatus()
})
