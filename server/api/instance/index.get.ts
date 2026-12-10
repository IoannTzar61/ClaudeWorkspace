import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/auth'
import { instanceView } from '../../utils/instance'

/** Версия видна всем; обновления — учёткам с правом «Обновлять панель»; домен — только главной учётке. */
export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  return instanceView(user)
})
