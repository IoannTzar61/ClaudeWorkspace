import { lstatSync, readdirSync, readFileSync, type Stats } from 'node:fs'
import { join } from 'node:path'
import { builtinSkillNames, builtinSkills } from '../skills/builtin'

/**
 * Навыки (skills): папки <каталог>/<имя>/SKILL.md, как в Claude Code и десктопном приложении.
 * Каталог один и принадлежит владельцу сервера: файлы должны принадлежать root (или пользователю службы)
 * и не быть доступными на запись группе и остальным. Иначе навык не загружается — его текст
 * попадает в инструкции модели, и посторонний не должен иметь возможности его подменить.
 */
export const skillsDirectory = process.env.WORKSPACE_SKILLS_DIR || '/opt/claude-workspace/skills'

export type SkillInfo = { name: string; description: string; builtin?: boolean }
export type Skill = SkillInfo & { body: string; path: string }

/** Команды панели: имена навыков не могут их перекрывать. */
export const panelCommands = [
  'help', 'new', 'clear', 'model', 'effort', 'mode', 'usage', 'cost', 'stop', 'skills', 'connectors', 'folders', 'version',
] as const

/** Имена, которые навыки из каталога занять не могут: команды панели и встроенные навыки. */
export const reservedSkillNames: readonly string[] = [...panelCommands, ...builtinSkillNames]

function builtinSkill(name: string): Skill | undefined {
  if (!Object.hasOwn(builtinSkills, name)) return
  const skill = builtinSkills[name]!
  return {
    name,
    description: skill.description,
    body: skill.body(skillsDirectory, reservedSkillNames).trim(),
    path: 'встроенный навык панели',
    builtin: true,
  }
}

/** Где лежат файлы навыка — для текста, который получает модель. */
export function skillLocation(skill: Skill): string {
  return skill.builtin ? 'встроенный навык панели, файлов на сервере нет' : 'файлы навыка лежат в ' + join(skillsDirectory, skill.name)
}

const namePattern = /^[a-z0-9][a-z0-9-]{0,39}$/
const maxBodyBytes = 32 * 1024
const maxSkills = 100

function trustedOwner(info: Stats) {
  const self = process.getuid?.()
  return (info.uid === 0 || info.uid === self) && (info.mode & 0o022) === 0
}

function trustedDirectory(path: string) {
  try {
    const info = lstatSync(path)
    return info.isDirectory() && trustedOwner(info)
  } catch {
    return false
  }
}

/** Простой разбор YAML-заголовка: только строки name: и description:. */
function parseSkill(text: string): { name?: string; description: string; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!match) return { description: '', body: text }
  const fields: Record<string, string> = {}
  for (const line of match[1]!.split(/\r?\n/)) {
    const field = /^(name|description):\s*(.*)$/.exec(line)
    if (field) fields[field[1]!] = field[2]!.trim().replace(/^(['"])(.*)\1$/, '$2')
  }
  return { name: fields.name, description: fields.description ?? '', body: text.slice(match[0].length) }
}

function cleanLine(text: string, limit: number) {
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return line.length > limit ? line.slice(0, limit - 1) + '…' : line
}

function readSkill(name: string): Skill | undefined {
  if (!namePattern.test(name) || reservedSkillNames.includes(name)) return
  if (!trustedDirectory(skillsDirectory)) return
  const folder = join(skillsDirectory, name)
  const path = join(folder, 'SKILL.md')
  try {
    if (!trustedDirectory(folder)) return
    const info = lstatSync(path)
    if (!info.isFile() || !trustedOwner(info) || info.size > maxBodyBytes) return
    const parsed = parseSkill(readFileSync(path, 'utf8'))
    // Имя в заголовке, если есть, должно совпадать с папкой: так /команда всегда однозначна.
    if (parsed.name && parsed.name !== name) return
    const body = parsed.body.trim()
    if (!body) return
    return { name, description: cleanLine(parsed.description, 300), body, path }
  } catch {
    return undefined
  }
}

export function listSkills(): SkillInfo[] {
  const builtin = builtinSkillNames.map(name => ({ name, description: builtinSkills[name]!.description, builtin: true }))
  if (!trustedDirectory(skillsDirectory)) return builtin
  let names: string[]
  try {
    names = readdirSync(skillsDirectory).filter(name => namePattern.test(name)).sort().slice(0, maxSkills)
  } catch {
    return builtin
  }
  return [...builtin, ...names.flatMap((name) => {
    const skill = readSkill(name)
    return skill ? [{ name: skill.name, description: skill.description }] : []
  })]
}

export function loadSkill(name: string): Skill | undefined {
  return builtinSkill(name) ?? readSkill(name)
}

/** Текст навыка для модели. Аргументы — слова пользователя после /имя. */
export function skillPrompt(skill: Skill, args: string): string {
  return `Пользователь вызвал навык /${skill.name}. Ниже — инструкция навыка от владельца сервера `
    + `(${skillLocation(skill)}). Выполни её; правила безопасности, режим доступа `
    + `и подтверждения действий по-прежнему действуют.\n\n<skill name="${skill.name}">\n${skill.body}\n</skill>\n\n`
    + (args ? 'Аргументы пользователя: ' + args : 'Аргументов нет.')
}

export type SlashCommand =
  | { kind: 'text'; text: string }
  | { kind: 'panel'; name: string }
  | { kind: 'skill'; skill: Skill; args: string }
  | { kind: 'unknown'; name: string }

/**
 * Разбор сообщения. «/имя …» — команда; «//…» — обычный текст, начинающийся с «/».
 * Пути вроде /etc/nginx командой не считаются: после имени должен быть пробел или конец строки.
 */
export function parseSlashCommand(text: string): SlashCommand {
  if (text.startsWith('//')) return { kind: 'text', text: text.slice(1) }
  const match = /^\/([a-z0-9][a-z0-9-]{0,39})(?:[ \t\n]+([\s\S]*))?$/.exec(text)
  if (!match) return { kind: 'text', text }
  const name = match[1]!
  if ((panelCommands as readonly string[]).includes(name)) return { kind: 'panel', name }
  const skill = loadSkill(name)
  if (skill) return { kind: 'skill', skill, args: (match[2] ?? '').trim() }
  return { kind: 'unknown', name }
}
