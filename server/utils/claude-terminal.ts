import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { accessSync, constants, lstatSync, mkdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createError, type H3Event } from 'h3'
import { sessionIsActive } from './auth'

type TerminalAction = 'login' | 'switch'
type TerminalInput = { id: string; data: string }
type Terminal = {
  id: string
  owner: string
  write: (data: string) => void
}

const stateDirectory = '/var/lib/claude-workspace'
const accountDirectory = join(stateDirectory, 'cli-account')
const loginLock = join(accountDirectory, '.native-auth.lock')
const terminalGeometry = 'stty rows 32 cols 1024 -echo && '
const cliLogin = 'exec "$CLAUDE_WORKSPACE_NATIVE_CLI" auth login --claudeai'
const cliSwitch = '"$CLAUDE_WORKSPACE_NATIVE_CLI" auth logout && ' + cliLogin
const maxDurationMs = 15 * 60_000
const maxOutputBytes = 96 * 1024
const maxInputBytes = 4096
const maxTotalInputBytes = 16 * 1024
const encoder = new TextEncoder()
const requireFromApp = createRequire(import.meta.url)

let activeTerminal: Terminal | undefined

function assertPrivateOwner(path: string, uid: number) {
  const entry = lstatSync(path)
  if (!entry.isDirectory() || entry.uid !== uid || (entry.mode & 0o077)) {
    throw new Error('Invalid state directory')
  }
}

function startNativeProcess(action: TerminalAction) {
  if (process.env.WORKSPACE_ASSISTANT_MODE === 'demo') {
    throw createError({ statusCode: 403, statusMessage: 'Claude Code sign-in is unavailable in demo mode' })
  }

  try {
    const uid = process.getuid?.()
    if (process.platform !== 'linux' || uid === undefined || process.env.STATE_DIRECTORY !== stateDirectory) {
      throw new Error('Unsupported runtime')
    }

    // systemd provides a protected mount at StateDirectory. Its public path
    // may be a symlink outside the unit, so inspect its resolved inode.
    const owner = statSync(stateDirectory)
    if (!owner.isDirectory() || owner.uid !== uid || (owner.mode & 0o077)) throw new Error('Invalid state mount')
    mkdirSync(accountDirectory, { recursive: true, mode: 0o700 })
    assertPrivateOwner(accountDirectory, uid)

    const packagePath = requireFromApp.resolve('@anthropic-ai/claude-agent-sdk-linux-x64/package.json')
    const executable = join(dirname(packagePath), 'claude')
    for (const binary of [executable, '/usr/bin/flock', '/usr/bin/script']) accessSync(binary, constants.X_OK)

    // flock and script exec a fixed program. The browser only sends terminal
    // bytes to Claude Code. The PTY has no transcript file or inherited secrets.
    return spawn('/usr/bin/flock', [
      '--nonblock', '--no-fork', loginLock,
      '/usr/bin/script', '--quiet', '--return', '--flush', '--echo', 'never',
      '--command', terminalGeometry + (action === 'switch' ? cliSwitch : cliLogin), '/dev/null',
    ], {
      cwd: accountDirectory,
      env: {
        PATH: '/usr/bin:/bin',
        SHELL: '/bin/sh',
        HOME: accountDirectory,
        LANG: 'C.UTF-8',
        TERM: 'dumb',
        CLAUDE_WORKSPACE_NATIVE_CLI: executable,
        CLAUDE_CONFIG_DIR: accountDirectory,
        XDG_CONFIG_HOME: join(accountDirectory, 'xdg-config'),
        DISABLE_AUTOUPDATER: '1',
        DISABLE_NON_ESSENTIAL_TRAFFIC: '1',
      },
    })
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'Claude Code terminal unavailable' })
  }
}

export function readTerminalAction(body: unknown): TerminalAction {
  if (body && typeof body === 'object' && Object.keys(body).length === 1 && 'action' in body
      && (body.action === 'login' || body.action === 'switch')) return body.action
  throw createError({ statusCode: 400, statusMessage: 'Invalid Claude Code terminal action' })
}

export function openClaudeTerminal(event: H3Event, owner: string, action: TerminalAction): ReadableStream<Uint8Array> {
  if (activeTerminal) throw createError({ statusCode: 409, statusMessage: 'Claude Code terminal is already open' })
  if (event.node.res.destroyed) throw createError({ statusCode: 499, statusMessage: 'Connection closed' })

  const child: ChildProcessWithoutNullStreams = startNativeProcess(action)
  const id = randomBytes(24).toString('base64url')
  let stopped = false
  let cancelled = false
  let inputBytes = 0
  let outputBytes = 0

  function stop() {
    if (stopped) return
    stopped = true
    // util-linux script forwards SIGTERM to its PTY child, with a timed kill
    // fallback, and releases the flock only after removing that child.
    child.kill('SIGTERM')
    child.stdout.resume()
  }

  const timeout = setTimeout(stop, maxDurationMs)
  function disconnect() {
    cancelled = true
    stop()
  }
  event.node.res.once('close', disconnect)

  activeTerminal = {
    id,
    owner,
    write(data) {
      if (stopped || !child.stdin.writable) {
        throw createError({ statusCode: 409, statusMessage: 'Claude Code terminal has closed' })
      }
      const size = Buffer.byteLength(data)
      if (inputBytes + size > maxTotalInputBytes || child.stdin.writableNeedDrain) {
        throw createError({ statusCode: 429, statusMessage: 'Claude Code terminal input limit reached' })
      }
      inputBytes += size
      child.stdin.write(data)
    },
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      function emit(frame: { type: 'start'; id: string } | { type: 'output'; text: string } | { type: 'exit'; ok: boolean }) {
        if (cancelled || event.node.res.destroyed) return
        controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n'))
      }

      emit({ type: 'start', id })
      let sessionChecks = 0
      const sessionCheck = setInterval(() => {
        try {
          if (!sessionIsActive(owner)) stop()
        } catch {
          stop()
        }
        // Keep the HTTP response open through the proxy while the owner is in
        // Anthropic's browser flow. Empty lines carry no terminal data.
        if (++sessionChecks % 10 === 0 && !stopped && !cancelled && (controller.desiredSize ?? 0) > 0) {
          controller.enqueue(encoder.encode('\n'))
        }
      }, 3000)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (text: string) => {
        outputBytes += Buffer.byteLength(text)
        if (outputBytes > maxOutputBytes) {
          stop()
          return
        }
        emit({ type: 'output', text })
        if (!stopped && !cancelled && (controller.desiredSize ?? 0) <= 0) child.stdout.pause()
      })
      child.stderr.resume()
      child.stdin.on('error', stop)
      child.on('error', stop)
      child.once('close', code => {
        clearTimeout(timeout)
        clearInterval(sessionCheck)
        event.node.res.off('close', disconnect)
        activeTerminal = undefined
        emit({ type: 'exit', ok: code === 0 && !stopped })
        if (!cancelled) controller.close()
      })
    },
    pull() {
      child.stdout.resume()
    },
    cancel: disconnect,
  }, {
    highWaterMark: 16 * 1024,
    size: chunk => chunk.byteLength,
  })
}

export function writeClaudeTerminal(owner: string, body: unknown) {
  const input = body as Partial<TerminalInput> | null
  if (!input || typeof input.id !== 'string' || typeof input.data !== 'string'
      || !/^[A-Za-z0-9_-]{32}$/.test(input.id) || !input.data || input.data.includes('\0')
      || Buffer.byteLength(input.data) > maxInputBytes) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid Claude Code terminal input' })
  }
  if (!activeTerminal || activeTerminal.id !== input.id || activeTerminal.owner !== owner) {
    throw createError({ statusCode: 404, statusMessage: 'Claude Code terminal not found' })
  }
  activeTerminal.write(input.data)
}
