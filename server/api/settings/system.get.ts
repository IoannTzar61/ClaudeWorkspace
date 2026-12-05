import { readFile, statfs } from 'node:fs/promises'
import { cpus, hostname, loadavg, totalmem, freemem, uptime } from 'node:os'
import { dirname, resolve } from 'node:path'
import { defineEventHandler } from 'h3'
import { requirePermission } from '../../utils/auth'
import { attachmentsUsage } from '../../utils/attachments'

type Disk = { path: string; total: number; used: number; free: number }

async function disk(path: string): Promise<Disk | null> {
  try {
    const stats = await statfs(path)
    const total = stats.blocks * stats.bsize
    const free = stats.bavail * stats.bsize
    // Как в df: «занято» не включает резерв root.
    const used = total - stats.bfree * stats.bsize
    return { path, total, used, free }
  } catch {
    return null
  }
}

/** MemAvailable точнее freemem(): учитывает кэш, который система может освободить. */
async function memory() {
  const total = totalmem()
  let available = freemem()
  let swapTotal = 0
  let swapFree = 0
  try {
    const info = await readFile('/proc/meminfo', 'utf8')
    const value = (key: string) => {
      const match = info.match(new RegExp('^' + key + ':\\s+(\\d+) kB', 'm'))
      return match ? Number(match[1]) * 1024 : null
    }
    available = value('MemAvailable') ?? available
    swapTotal = value('SwapTotal') ?? 0
    swapFree = value('SwapFree') ?? 0
  } catch { /* Не Linux — остаёмся на данных os. */ }
  return { total, available, used: total - available, swapTotal, swapUsed: swapTotal - swapFree }
}

export default defineEventHandler(async (event) => {
  requirePermission(event, 'server')
  const dataDir = dirname(resolve(process.env.WORKSPACE_DB_PATH || '.workspace-data/workspace.sqlite'))
  const [root, data, mem] = await Promise.all([disk('/'), disk(dataDir), memory()])
  const disks = [root, data].filter((item, index, list): item is Disk =>
    item !== null && (index === 0 || item.total !== list[0]?.total || item.free !== list[0]?.free))
  const processMemory = process.memoryUsage()
  return {
    hostname: hostname(),
    uptime: Math.round(uptime()),
    cpu: { count: cpus().length, model: cpus()[0]?.model?.trim() || '', load: loadavg() },
    memory: mem,
    disks,
    app: {
      uptime: Math.round(process.uptime()),
      rss: processMemory.rss,
      node: process.version,
      uid: typeof process.getuid === 'function' ? process.getuid() : null,
    },
    files: (() => { try { return attachmentsUsage() } catch { return null } })(),
    checkedAt: new Date().toISOString(),
  }
})
