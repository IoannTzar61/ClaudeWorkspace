import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/auth'
import { listConnectorPermissions } from '../../utils/connectors'

/** Инструменты коннекторов, которым учётка разрешила работать без вопросов («Разрешать всегда»). */
export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  return { allowed: listConnectorPermissions(user.id) }
})
