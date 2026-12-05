import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../utils/auth'
import { downloadFile, requireCloudUser } from '../../utils/cloud'
import { findChat } from '../../utils/chats'
import { saveUpload } from '../../utils/attachments'

// Файл из облака становится обычным вложением к следующему сообщению: { chatId, remote, path }.
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireCloudUser(event)
  const body = await readWorkspaceJson(event, 8 * 1024) as Record<string, unknown> | null
  const { user } = requireCloudUser(event)
  const chat = findChat(user.id, typeof body?.chatId === 'string' ? body.chatId : undefined)
  const file = await downloadFile(body?.remote, body?.path)
  return { attachment: saveUpload(chat.id, file.name, file.data) }
})
