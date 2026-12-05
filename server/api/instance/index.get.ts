import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/auth'
import { currentVersion, instanceStatus } from '../../utils/instance'

/** Версия видна всем; обновления, домен и ход операций — только главной учётке. */
export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  if (!user.primary) return { version: currentVersion(), manage: false }
  return { ...instanceStatus(), manage: true }
})
