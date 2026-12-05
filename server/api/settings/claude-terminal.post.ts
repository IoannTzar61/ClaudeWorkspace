import { defineEventHandler, sendStream, setResponseHeaders } from 'h3'
import { assertSameOrigin, readWorkspaceJson, requireAdmin } from '../../utils/auth'
import { openClaudeTerminal, readTerminalAction } from '../../utils/claude-terminal'

export default defineEventHandler(async event => {
  assertSameOrigin(event)
  requireAdmin(event)
  const action = readTerminalAction(await readWorkspaceJson(event, 128))
  const owner = requireAdmin(event).tokenHash
  const terminal = openClaudeTerminal(event, owner, action)
  setResponseHeaders(event, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  })
  return sendStream(event, terminal)
})
