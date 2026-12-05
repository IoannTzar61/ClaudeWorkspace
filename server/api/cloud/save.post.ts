import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson } from '../../utils/auth'
import { requireCloudUser, uploadFile } from '../../utils/cloud'
import { attachmentForDownload } from '../../utils/attachments'

// Сохранить файл из чата (свой или отданный Claude) в облако: { attachmentId, remote, folder }.
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireCloudUser(event)
  const body = await readWorkspaceJson(event, 8 * 1024) as Record<string, unknown> | null
  const { user } = requireCloudUser(event)
  const { row } = attachmentForDownload(user.id, typeof body?.attachmentId === 'string' ? body.attachmentId : undefined)
  const path = await uploadFile(body?.remote, body?.folder ?? '', row.path, row.name)
  return { path }
})
