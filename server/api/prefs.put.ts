import { defineEventHandler } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireUser } from '../utils/auth'
import { setPrefs } from '../utils/prefs'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const { user } = requireUser(event)
  return setPrefs(user.id, await readWorkspaceJson(event, 2_000))
})
