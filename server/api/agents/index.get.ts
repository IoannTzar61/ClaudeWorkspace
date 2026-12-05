import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/auth'
import { listAgents } from '../../utils/agents'

export default defineEventHandler((event) => ({ agents: listAgents(requireUser(event).user.id) }))
