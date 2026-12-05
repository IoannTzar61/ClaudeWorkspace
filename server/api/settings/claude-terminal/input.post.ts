import { defineEventHandler, sendNoContent } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireAdmin } from '../../../utils/auth'
import { writeClaudeTerminal } from '../../../utils/claude-terminal'

export default defineEventHandler(async event => {
  assertSameOrigin(event)
  requireAdmin(event)
  const input = await readWorkspaceJson(event, 32 * 1024)
  writeClaudeTerminal(requireAdmin(event).tokenHash, input)
  return sendNoContent(event)
})
