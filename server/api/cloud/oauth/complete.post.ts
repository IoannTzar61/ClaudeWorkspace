import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../../utils/auth'
import { requireCloudUser } from '../../../utils/cloud'
import { completeOAuth } from '../../../utils/cloud-oauth'

/** Запасной путь, если панель не увидела адрес возврата сама: адрес вставляют из строки встроенного браузера. */
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireCloudUser(event)
  const body = await readWorkspaceJson(event, 8 * 1024)
  requireCloudUser(event)
  return { job: await completeOAuth(body) }
})
