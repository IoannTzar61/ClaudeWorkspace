import { defineEventHandler } from 'h3'
import { sessionStatus } from '../../utils/auth'

export default defineEventHandler(sessionStatus)
