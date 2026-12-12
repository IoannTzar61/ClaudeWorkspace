import { defineEventHandler } from 'h3'
import { assertSameOrigin } from '../../utils/auth'
import { openBrowser, requireBrowserUser } from '../../utils/browser'

export default defineEventHandler(async (event) => {
  requireBrowserUser(event)
  assertSameOrigin(event)
  return openBrowser(event)
})
