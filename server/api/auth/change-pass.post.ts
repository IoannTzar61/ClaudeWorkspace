import { createError, defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser, verifyPassword } from '../../utils/auth'
import { changeOwnPassword, passwordHashOf } from '../../utils/users'

let attempts = new Map<string, { count: number; until: number }>()

// Смена своего пароля: нужен текущий пароль. Другие сессии этой учётки закрываются.
export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  requireUser(event)
  const body = await readWorkspaceJson(event, 4096)
  const { user, tokenHash } = requireUser(event)
  const input = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const now = Date.now()
  if (attempts.size > 1000) attempts = new Map()
  const bucket = attempts.get(user.id)
  if (bucket && bucket.until > now && bucket.count >= 5) {
    throw createError({ statusCode: 429, message: 'Слишком много попыток. Подождите минуту.' })
  }
  if (typeof input.current !== 'string' || !await verifyPassword(passwordHashOf(user.id), input.current)) {
    attempts.set(user.id, bucket && bucket.until > now ? { ...bucket, count: bucket.count + 1 } : { count: 1, until: now + 60_000 })
    throw createError({ statusCode: 400, message: 'Текущий пароль указан неверно.' })
  }
  if (input.current === input.next) {
    throw createError({ statusCode: 400, message: 'Новый пароль совпадает с текущим.' })
  }
  await changeOwnPassword(user.id, tokenHash, input.next)
  attempts.delete(user.id)
  return { ok: true }
})
