import { createError, defineEventHandler, getRequestHeader, getRouterParam } from 'h3'
import { assertSameOrigin, requireUser } from '../../../utils/auth'
import { findChat } from '../../../utils/chats'
import { receiveUpload } from '../../../utils/attachments'

// Файл приходит «сырым» телом запроса, имя — в заголовке X-File-Name (encodeURIComponent).
// С v0.9.6 тело пишется на диск потоком (до 2 ГБ), а не собирается в памяти.
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  const chat = findChat(user.id, getRouterParam(event, 'id'))
  const declared = Number(getRequestHeader(event, 'content-length'))
  let name = ''
  try {
    name = decodeURIComponent(getRequestHeader(event, 'x-file-name') ?? '')
  } catch {
    throw createError({ statusCode: 400, message: 'Некорректное имя файла.' })
  }
  const request = event.node.req
  try {
    return { attachment: await receiveUpload(chat.id, name, declared, request.iterator({ destroyOnReturn: false })) }
  } catch (error) {
    // Остаток тела дочитываем вхолостую, чтобы клиент получил ответ с ошибкой, а не обрыв.
    request.resume()
    throw error
  }
})
