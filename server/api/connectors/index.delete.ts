import { defineEventHandler } from 'h3'
import { assertSameOrigin, requireUser } from '../../utils/auth'
import { resetConnectorPermissions } from '../../utils/connectors'

/** Сбросить все «Разрешать всегда»: следующие вызовы коннекторов снова будут спрашивать подтверждение. */
export default defineEventHandler((event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  resetConnectorPermissions(user.id)
  return { reset: true }
})
