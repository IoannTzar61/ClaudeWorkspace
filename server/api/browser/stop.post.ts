import { defineEventHandler } from 'h3'
import { assertSameOrigin } from '../../utils/auth'
import { requireBrowserUser, stopBrowser } from '../../utils/browser'

export default defineEventHandler(async (event) => {
  requireBrowserUser(event)
  assertSameOrigin(event)
  return stopBrowser()
})
