import { defineEventHandler, getRouterParam, sendNoContent, sendStream, setResponseHeaders } from 'h3'
import { requireUser } from '../../../utils/auth'
import { attachRun } from '../../../utils/active-runs'
import { findChat } from '../../../utils/chats'

const encoder = new TextEncoder()

// Подключиться к ответу, который уже идёт в этом чате: сначала приходит всё написанное, затем продолжение.
export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  const chat = findChat(user.id, getRouterParam(event, 'id'))
  let detach: (() => void) | null = null
  let closed = false
  let heartbeat: ReturnType<typeof setInterval> | undefined
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const finish = () => {
        if (closed) return
        closed = true
        clearInterval(heartbeat)
        try { controller.close() } catch { /* уже закрыт */ }
      }
      detach = attachRun(chat.id, user.id, (line) => {
        if (!closed) controller.enqueue(encoder.encode(line))
      }, finish)
      if (!detach) {
        // Ответ уже закончился — браузер просто перечитает историю.
        controller.enqueue(encoder.encode(JSON.stringify({ type: 'finished' }) + '\n'))
        finish()
        return
      }
      heartbeat = setInterval(() => {
        if (!closed && (controller.desiredSize ?? 0) > 0) controller.enqueue(encoder.encode('{"type":"ping"}\n'))
      }, 25_000)
    },
    cancel() {
      closed = true
      clearInterval(heartbeat)
      detach?.()
    },
  })
  event.node.res.once('close', () => detach?.())
  if (event.node.res.destroyed) return sendNoContent(event)
  setResponseHeaders(event, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  })
  return sendStream(event, stream)
})
