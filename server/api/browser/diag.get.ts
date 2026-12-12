import { defineEventHandler } from 'h3'
import { browserDiag, requireBrowserUser } from '../../utils/browser'

/** Мини-диагностика браузера сервера: Docker, образ, сеть, ограничения, контейнер, Neko, порт видео. */
export default defineEventHandler(async (event) => {
  requireBrowserUser(event)
  return { checks: await browserDiag() }
})
