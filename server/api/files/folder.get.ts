import { defineEventHandler, getQuery } from 'h3'
import { requireUser } from '../../utils/auth'
import { areaListing } from '../../utils/server-files'

/** v0.9.7: одна папка внутри /srv/workspace/<логин> — для окна «Файл с сервера». ?path=относительный/путь */
export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  return areaListing({ primary: user.primary, username: user.username }, getQuery(event).path)
})
