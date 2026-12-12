import { defineEventHandler } from 'h3'
import { browserStartPages, requireBrowserUser } from '../../utils/browser'

/** Стартовые страницы встроенного браузера (v0.9.4). */
export default defineEventHandler(async (event) => {
  requireBrowserUser(event)
  return { urls: await browserStartPages() }
})
