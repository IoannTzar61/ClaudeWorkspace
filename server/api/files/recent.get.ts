import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/auth'
import { recentFiles } from '../../utils/server-files'

/** v0.9.7: прошлые вложения учётки из всех её чатов — для окна «Файл с сервера». */
export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  return { files: recentFiles(user.id) }
})
