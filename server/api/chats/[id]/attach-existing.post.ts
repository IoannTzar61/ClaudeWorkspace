import { createError, defineEventHandler, getRouterParam } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../../../utils/auth'
import { findChat } from '../../../utils/chats'
import { attachAreaFile, attachStoredFile } from '../../../utils/server-files'

// v0.9.7: приложить файл, который уже есть на сервере: { attachmentId } — прошлое вложение,
// { path } — файл из папки учётки (путь относительно /srv/workspace/<логин>).
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  const chat = findChat(user.id, getRouterParam(event, 'id'))
  const body = await readWorkspaceJson(event, 8 * 1024) as Record<string, unknown> | null
  if (typeof body?.attachmentId === 'string') {
    return { attachment: await attachStoredFile(user.id, chat.id, body.attachmentId) }
  }
  if (typeof body?.path === 'string') {
    return { attachment: await attachAreaFile({ primary: user.primary, username: user.username }, chat.id, body.path) }
  }
  throw createError({ statusCode: 400, message: 'Не указан файл.' })
})
