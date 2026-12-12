import { defineEventHandler } from 'h3'
import { browserStatus, requireBrowserUser } from '../../utils/browser'

export default defineEventHandler(async (event) => {
  requireBrowserUser(event)
  return browserStatus()
})
