import { defineEventHandler, getRouterParam } from 'h3'
import { requireUser } from '../../../utils/auth'
import { findChat } from '../../../utils/chats'
import { foldersRoot, listChatFolders } from '../../../utils/folders'

/** Доверенные папки этого чата (/folders). */
export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  const chat = findChat(user.id, getRouterParam(event, 'id'))
  return {
    folders: listChatFolders(chat.id),
    // Где обычная учётка может просить папки; главной учётке доступен весь сервер, кроме защищённых путей.
    area: user.primary ? null : foldersRoot + '/' + user.username.toLowerCase(),
  }
})
