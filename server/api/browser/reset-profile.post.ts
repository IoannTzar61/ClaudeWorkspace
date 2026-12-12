import { defineEventHandler } from 'h3'
import { assertSameOrigin } from '../../utils/auth'
import { requireBrowserUser, resetBrowserProfile } from '../../utils/browser'

/** «Очистить профиль»: останавливает браузер и сбрасывает все входы на сайты (прошлый профиль — в profile.prev). */
export default defineEventHandler(async (event) => {
  requireBrowserUser(event)
  assertSameOrigin(event)
  return resetBrowserProfile()
})
