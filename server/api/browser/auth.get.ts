import { defineEventHandler, setResponseStatus } from 'h3'
import { requireBrowserUser } from '../../utils/browser'

/** Для auth_request в Nginx: 204 — пускать на /browser/, 401 и 403 — нет. */
export default defineEventHandler((event) => {
  requireBrowserUser(event)
  setResponseStatus(event, 204)
  return null
})
