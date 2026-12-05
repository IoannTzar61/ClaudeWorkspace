import { createReadStream } from 'node:fs'
import { defineEventHandler, getQuery, getRouterParam, sendStream, setResponseHeaders } from 'h3'
import { requireUser } from '../../utils/auth'
import { attachmentForDownload } from '../../utils/attachments'

function disposition(type: 'inline' | 'attachment', name: string) {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

// Скачивание только после входа. Картинки можно показать на странице, всё остальное — только как файл.
export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  const { row, kind } = attachmentForDownload(user.id, getRouterParam(event, 'id'))
  const inline = kind === 'image' && getQuery(event).download === undefined
  setResponseHeaders(event, {
    'Content-Type': inline ? row.mime : 'application/octet-stream',
    'Content-Length': String(row.size),
    'Content-Disposition': disposition(inline ? 'inline' : 'attachment', row.name),
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  })
  return sendStream(event, createReadStream(row.path))
})
