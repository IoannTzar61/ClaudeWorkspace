import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, readdirSync } from 'node:fs'
import { appendFile, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createError } from 'h3'
import { sessionIsActive } from './auth'

const descriptions = {
  services: 'Проверить, отвечают ли Claude Workspace и Nginx',
  disk: 'Проверить свободное место на разделе рабочего пространства',
}
export type DiagnosticAction = keyof typeof descriptions
/**
 * canTrust — можно «Разрешить всё до конца ответа»; canAlways — можно «Разрешать всегда»
 * (коннекторы claude.ai, как в десктопном приложении). Решение «всегда» возвращается как 'always',
 * запоминает его вызывающий код.
 */
export type ApprovalAsk = { action: string; title: string; description: string; canTrust?: boolean; canAlways?: boolean }
export type ApprovalDecision = boolean | 'always'
type ApprovalRequest = { type: 'approval'; id: string } & ApprovalAsk
type ApprovalResult = { type: 'approval-result'; id: string; allowed: boolean; trusted?: boolean }
type Scope = 'once' | 'turn' | 'always'
// owner — сессия, запустившая ответ (её закрытие отменяет запрос); userId — кто может ответить:
// любая сессия той же учётки, чтобы подтвердить команду фонового ответа с другого устройства.
type PendingApproval = {
  owner: string
  userId: string
  canTrust: boolean
  canAlways: boolean
  settle: (allow: boolean, scope: Scope) => void
}
export type ShellLogEntry = { mode: string; approvedBy: string; command: string }

const pending = new Map<string, PendingApproval>()
const exec = promisify(execFile)
const gibibyte = 1024 ** 3
const shellTimeoutMs = 120_000
const shellOutputLimit = 20_000
/** Сколько ждать решения пользователя. Пока ждём, таймаут ответа продолжает идти. */
const approvalWaitMs = 600_000

export function diagnosticAsk(action: DiagnosticAction, title: string): ApprovalAsk {
  return { action, title, description: descriptions[action] }
}

export function createProjectApprover(
  owner: string,
  userId: string,
  signal: AbortSignal,
  emit: (frame: ApprovalRequest | ApprovalResult) => void,
): (ask: ApprovalAsk) => Promise<ApprovalDecision> {
  // Запросы выстраиваются в очередь: пользователь видит их по одному, ни один не отклоняется молча.
  let queue: Promise<unknown> = Promise.resolve()
  // «Разрешить всё до конца ответа»: действует только в пределах этого запроса.
  let trusted = false
  const decide = async ({ action, title, description, canTrust, canAlways }: ApprovalAsk): Promise<ApprovalDecision> => {
    if (signal.aborted || !sessionIsActive(owner)) return false
    if (trusted && canTrust) return true
    {
      return await new Promise<ApprovalDecision>((resolve) => {
        const id = randomBytes(24).toString('base64url')
        const abort = () => settle(false, 'once')
        const timer = setTimeout(abort, approvalWaitMs)
        const sessionPoll = setInterval(() => {
          try {
            if (!sessionIsActive(owner)) abort()
          } catch {
            abort()
          }
        }, 3000)
        function settle(allow: boolean, scope: Scope) {
          if (!pending.delete(id)) return
          clearTimeout(timer)
          clearInterval(sessionPoll)
          signal.removeEventListener('abort', abort)
          let allowed = false
          try { allowed = allow && !signal.aborted && sessionIsActive(owner) } catch { /* Deny on session errors. */ }
          if (allowed && scope === 'turn' && canTrust) trusted = true
          resolve(allowed && scope === 'always' && canAlways ? 'always' : allowed)
          if (!signal.aborted) emit({ type: 'approval-result', id, allowed, ...(trusted ? { trusted: true } : {}) })
        }
        pending.set(id, { owner, userId, canTrust: Boolean(canTrust), canAlways: Boolean(canAlways), settle })
        signal.addEventListener('abort', abort, { once: true })
        try {
          emit({
            type: 'approval', id, action, title, description,
            ...(canTrust ? { canTrust: true } : {}), ...(canAlways ? { canAlways: true } : {}),
          })
        } catch {
          abort()
        }
      })
    }
  }
  return (ask) => {
    const next = queue.then(() => decide(ask))
    queue = next.catch(() => false)
    return next
  }
}

export function decideProjectApproval(id: string | undefined, userId: string, input: unknown): void {
  const keys = input && typeof input === 'object' ? Object.keys(input) : []
  if (!input || typeof input !== 'object' || keys.length < 1 || keys.length > 2
      || !('allow' in input) || typeof input.allow !== 'boolean'
      || keys.some(key => key !== 'allow' && key !== 'scope')
      || ('scope' in input && input.scope !== 'turn' && input.scope !== 'always')) {
    throw createError({ statusCode: 400, message: 'Укажите решение по запросу.' })
  }
  const approval = id && /^[A-Za-z0-9_-]{32}$/.test(id) ? pending.get(id) : undefined
  if (!approval || approval.userId !== userId) {
    throw createError({ statusCode: 404, message: 'Запрос подтверждения уже закрыт или принадлежит другой учётной записи.' })
  }
  const scope: Scope = 'scope' in input && (input.scope === 'turn' || input.scope === 'always') ? input.scope : 'once'
  if (scope === 'turn' && !approval.canTrust) {
    throw createError({ statusCode: 400, message: 'Для этого запроса нельзя разрешить всё сразу.' })
  }
  if (scope === 'always' && !approval.canAlways) {
    throw createError({ statusCode: 400, message: 'Для этого запроса нельзя разрешить навсегда.' })
  }
  approval.settle(input.allow, scope)
}

const commandLogPath = join(process.env.STATE_DIRECTORY?.split(':')[0] || '/var/lib/claude-workspace', 'commands.log')

async function logShellCommand(entry: ShellLogEntry, exit: number | string, seconds: number) {
  const line = JSON.stringify({ time: new Date().toISOString(), ...entry, exit, seconds }) + '\n'
  try {
    await appendFile(commandLogPath, line, { mode: 0o600 })
  } catch { /* Журнал не должен ломать выполнение команды. */ }
}

function clip(text: string) {
  return text.length > shellOutputLimit
    ? '…(обрезано, показаны последние ' + shellOutputLimit + ' символов)\n' + text.slice(-shellOutputLimit)
    : text
}

type ShellOutcome = { code: number | string; stdout: string; stderr: string; aborted: boolean }

/**
 * Запускает bash в собственной группе процессов. При остановке ответа или таймауте
 * убивается вся группа (bash и все его потомки), а не только bash.
 * Фоновые задачи через systemd-run живут в своих юнитах и не затрагиваются.
 */
const shellPath = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
const panelRoot = '/opt/claude-workspace'
export const skillsWritableDir = panelRoot + '/skills'

/**
 * Защита от случайной порчи для Shell в «Обычном чате» (главная учётка): команда идёт в отдельном
 * юните systemd, где файлы панели, её данные, юниты и ядро (/boot, модули, /proc/sys) только для чтения.
 * Это защита от ошибок, а не от злого умысла: root внутри может создать новый юнит через systemd-run.
 */
function sandboxPaths(): string[] {
  let units: string[] = []
  try {
    units = readdirSync('/etc/systemd/system').filter(name => name.startsWith('claude-workspace'))
      .map(name => '-/etc/systemd/system/' + name)
  } catch { /* без юнитов */ }
  return [panelRoot, '/etc/claude-workspace', '/var/lib/claude-workspace', '/boot', '-/usr/lib/modules', ...units]
}

function sandboxArgs(unit: string, command: string): string[] {
  // Папка навыков должна существовать до запуска: внутри юнита /opt/claude-workspace только для чтения.
  // UMask панели 0077, поэтому права задаём явно.
  try {
    mkdirSync(skillsWritableDir, { mode: 0o755 })
    chmodSync(skillsWritableDir, 0o755)
  } catch { /* уже есть */ }
  return [
    '--pipe', '--wait', '--quiet', '--collect', '--service-type=exec', '--unit=' + unit,
    '-p', 'RuntimeMaxSec=' + Math.ceil(shellTimeoutMs / 1000 + 5),
    '-p', 'ProtectKernelModules=yes', '-p', 'ProtectKernelTunables=yes',
    '-p', 'ReadOnlyPaths=' + sandboxPaths().join(' '),
    '-p', 'ReadWritePaths=-' + skillsWritableDir,
    '-p', 'WorkingDirectory=/',
    '-E', 'PATH=' + shellPath, '-E', 'LANG=C.UTF-8', '-E', 'HOME=/root', '-E', 'TERM=dumb',
    '-E', 'DEBIAN_FRONTEND=noninteractive',
    '--', '/bin/bash', '-c', command,
  ]
}

/** Пакеты ядра в изолированном юните не поставить (/boot и модули только для чтения), dpkg останется недонастроенным. */
const kernelPackagePattern = /\b(dist-upgrade|full-upgrade)\b|\blinux-(image|headers|modules|generic|virtual|kvm|aws|azure|gcp|oem|lowlatency)|\b(grub-install|update-grub|update-initramfs|modprobe|insmod|rmmod|kexec|sysctl\s+-w)\b/

export function sandboxRefusal(command: string): string | undefined {
  if (kernelPackagePattern.test(command)) {
    return 'В «Обычном чате» ядро защищено: обновление ядра, загрузчика, модулей и параметров ядра (dist-upgrade, '
      + 'full-upgrade, пакеты linux-*, grub, initramfs, modprobe, sysctl -w) здесь недоступно. Для обычного обновления '
      + 'пакетов используй apt-get upgrade (оно не ставит новые ядра). Ядро обновляют в режиме «Сервер» (/mode server).'
  }
  return undefined
}

function spawnShell(command: string, signal: AbortSignal, sandbox = false): Promise<ShellOutcome> {
  return new Promise((resolve) => {
    const limit = 4 * 1024 * 1024
    let stdout = ''
    let stderr = ''
    let reason: 'timeout' | 'aborted' | '' = ''
    let child: ChildProcess
    const unit = sandbox ? 'cw-chat-shell-' + randomBytes(6).toString('hex') : ''
    try {
      child = spawn(sandbox ? '/usr/bin/systemd-run' : '/bin/bash', sandbox ? sandboxArgs(unit, command) : ['-c', command], {
        cwd: '/',
        env: {
          PATH: shellPath,
          LANG: 'C.UTF-8',
          HOME: process.env.HOME || '/tmp',
          TERM: 'dumb',
        },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolve({ code: 'ошибка запуска', stdout: '', stderr: String((error as Error)?.message ?? error), aborted: false })
      return
    }
    const killGroup = (signalName: NodeJS.Signals) => {
      if (!child.pid) return
      try { process.kill(-child.pid, signalName) } catch { /* группа уже завершилась */ }
    }
    const stop = (why: 'timeout' | 'aborted') => {
      if (reason) return
      reason = why
      // Команда живёт в своём юните: убить клиент systemd-run мало, останавливаем сам юнит.
      if (unit) execFile('/usr/bin/systemctl', ['stop', '--no-block', unit + '.service'], () => { /* юнит уже завершился */ })
      killGroup('SIGTERM')
      setTimeout(() => killGroup('SIGKILL'), 3000).unref()
    }
    const onAbort = () => stop('aborted')
    const timer = setTimeout(() => stop('timeout'), shellTimeoutMs)
    signal.addEventListener('abort', onAbort, { once: true })
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      stdout = (stdout + chunk).slice(-limit)
    })
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-limit)
    })
    let done = false
    const finish = (code: number | string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      // Добиваем оставшихся потомков, если bash уже вышел, а они нет.
      if (reason) killGroup('SIGKILL')
      resolve({
        code: reason === 'timeout' ? 'прервано по таймауту ' + shellTimeoutMs / 1000 + ' с'
          : reason === 'aborted' ? 'остановлено пользователем' : code,
        stdout, stderr, aborted: reason === 'aborted',
      })
    }
    child.on('error', error => finish('ошибка запуска: ' + error.message))
    child.on('close', (code, killedBy) => finish(code ?? (killedBy ? 'сигнал ' + killedBy : 'неизвестно')))
    if (signal.aborted) onAbort()
  })
}

export async function runShellCommand(command: string, signal: AbortSignal, log?: ShellLogEntry, sandbox = false): Promise<string> {
  signal.throwIfAborted()
  const started = Date.now()
  // Запись до запуска: след останется, даже если панель упадёт во время команды.
  if (log) await logShellCommand(log, 'запущена', 0)
  const { code, stdout, stderr, aborted } = await spawnShell(command, signal, sandbox)
  if (log) await logShellCommand(log, code, Math.round((Date.now() - started) / 100) / 10)
  signal.throwIfAborted()
  if (aborted) throw new Error('aborted')
  const parts = ['Код выхода: ' + code + ' (' + ((Date.now() - started) / 1000).toFixed(1) + ' с)']
  if (stdout) parts.push('--- stdout ---\n' + clip(stdout))
  if (stderr) parts.push('--- stderr ---\n' + clip(stderr))
  if (!stdout && !stderr) parts.push('(нет вывода)')
  return parts.join('\n')
}

export async function runProjectDiagnostic(action: DiagnosticAction, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  if (action === 'disk') {
    const stat = await statfs('/var/lib/claude-workspace')
    signal.throwIfAborted()
    return 'Раздел рабочего пространства: ' + Math.floor(stat.bavail * stat.bsize / gibibyte)
      + ' ГиБ доступно из ' + Math.floor(stat.blocks * stat.bsize / gibibyte) + ' ГиБ.'
  }
  if (action !== 'services') throw new Error('Неизвестная проверка')
  const curlArgs = ['-q', '--fail', '--silent', '--noproxy', '*', '--connect-timeout', '3', '--max-time', '5']
  async function check(url: string, localAddress: string[] = []) {
    try {
      const { stdout } = await exec('/usr/bin/curl', [...curlArgs, ...localAddress, '--', url], {
        env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
        signal,
        timeout: 6500,
        maxBuffer: 4096,
      })
      const health = JSON.parse(stdout)
      return health.ready === true && health.authenticated === false ? 'отвечает' : 'не готов'
    } catch {
      signal.throwIfAborted()
      return 'не отвечает'
    }
  }
  async function checkProxy() {
    const origin = new URL(process.env.WORKSPACE_ORIGIN || 'http://127.0.0.1:8080')
    if (origin.protocol === 'https:' && /^[a-z0-9.-]+$/.test(origin.hostname) && !origin.port) {
      return check(origin.origin + '/api/auth/session', ['--proto', '=https',
        '--connect-to', origin.hostname + ':443:127.0.0.1:443'])
    }
    return origin.origin === 'http://127.0.0.1:8080'
      ? check('http://127.0.0.1:8080/api/auth/session', ['--proto', '=http'])
      : 'адрес проверки не настроен'
  }
  const [app, proxy] = await Promise.all([
    check('http://127.0.0.1:3000/api/auth/session', ['--proto', '=http']),
    checkProxy(),
  ])
  return 'Claude Workspace: ' + app + '\nNginx: ' + proxy
}
