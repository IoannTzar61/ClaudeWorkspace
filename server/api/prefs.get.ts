import { defineEventHandler } from 'h3'
import { requireUser } from '../utils/auth'
import { getPrefs } from '../utils/prefs'

export default defineEventHandler(event => getPrefs(requireUser(event).user.id))
