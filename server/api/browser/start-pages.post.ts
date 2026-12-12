import { createError, defineEventHandler, readBody } from 'h3'
import { assertSameOrigin } from '../../utils/auth'
import { requireBrowserUser, setBrowserStartPages } from '../../utils/browser'

/** Сохранить стартовые страницы: { urls: string[] }, до 10 адресов http(s). Применяются при следующем запуске браузера. */
export default defineEventHandler(async (event) => {
  requireBrowserUser(event)
  assertSameOrigin(event)
  const body = await readBody<{ urls?: unknown }>(event)
  if (!body || !Array.isArray(body.urls) || body.urls.some(url => typeof url !== 'string')) {
    throw createError({ statusCode: 400, message: 'Нужен список адресов.' })
  }
  return { urls: await setBrowserStartPages(body.urls as string[]) }
})
