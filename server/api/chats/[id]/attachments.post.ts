import { createError, defineEventHandler, getRequestHeader, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/auth'
import { findChat } from '../../../utils/chats'
import { maxUploadBytes, saveUpload } from '../../../utils/attachments'

// Файл приходит «сырым» телом запроса, имя — в заголовке X-File-Name (encodeURIComponent).
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  const chat = findChat(user.id, getRouterParam(event, 'id'))
  const declared = Number(getRequestHeader(event, 'content-length'))
  if (!Number.isFinite(declared) || declared > maxUploadBytes) {
    throw createError({ statusCode: 413, message: 'Файл больше 25 МБ.' })
  }
  let name = ''
  try {
    name = decodeURIComponent(getRequestHeader(event, 'x-file-name') ?? '')
  } catch {
    throw createError({ statusCode: 400, message: 'Некорректное имя файла.' })
  }

  const request = event.node.req
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > maxUploadBytes) {
      request.resume()
      throw createError({ statusCode: 413, message: 'Файл больше 25 МБ.' })
    }
    chunks.push(buffer)
  }
  return { attachment: saveUpload(chat.id, name, Buffer.concat(chunks, bytes)) }
})
