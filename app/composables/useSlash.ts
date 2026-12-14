// Слеш-команды поля ввода (вынесено из app.vue в 0.9.7, шаг 1.2e).
// Команды панели выполняются здесь, без модели и без расхода токенов. «/имя» навыка уходит на сервер,
// там подставляется текст навыка (server/utils/skills.ts). «//текст» — обычный текст, начинающийся с «/».
import { computed, nextTick, ref, watch } from 'vue'
import { errorText, request } from '~/utils/api'
import type { EffortChoice, ModelChoice } from '~/utils/agents'
import type { InstanceStatus } from '~/utils/instance'

export type SlashSuggestion = { name: string; hint: string }
export type SkillInfo = { name: string; description: string; builtin?: boolean }

type Value<T> = { value: T }
type Get<T> = { readonly value: T }
type Option<T> = { value: T; label: string }

/** Что команды берут из app.vue. Имена совпадают с именами в app.vue. */
export type SlashContext = {
  draft: Value<string>
  error: Value<string>
  activeId: Get<string>
  draftsByChat: Map<string, string>
  composer: Get<HTMLTextAreaElement | null>
  outgoing: Get<{ chatId: string } | null>
  activeChat: Get<{ groupId?: string | null } | undefined>
  visibleModels: Get<Option<ModelChoice>[]>
  visibleEfforts: Get<Option<EffortChoice>[]>
  visibleModes: Get<Option<string>[]>
  selectedModel: Value<ModelChoice>
  selectedEffort: Value<EffortChoice>
  /** В app.vue — ProjectMode | ''; значение берётся из visibleModes. */
  projectMode: Value<string>
  projectAvailable: Get<boolean>
  canSeeUsage: Get<boolean>
  instance: Get<InstanceStatus | null>
  expireSession: (caught: unknown) => boolean
  rememberChatSettings: () => Promise<unknown>
  createChat: (groupId?: unknown) => Promise<unknown>
  stopReply: () => Promise<unknown>
  openSettings: (tab: 'usage') => void
  loadInstance: () => Promise<unknown>
}

const panelCommandList: SlashSuggestion[] = [
  { name: 'help', hint: 'Список команд' },
  { name: 'new', hint: 'Новый чат' },
  { name: 'clear', hint: 'Новый чат (как /new)' },
  { name: 'model', hint: 'Модель: opus | sonnet | haiku | auto' },
  { name: 'effort', hint: 'Глубина: low | medium | high' },
  { name: 'mode', hint: 'Режим: chat | read | edit | server | auto | auto-full' },
  { name: 'usage', hint: 'Расход и лимиты' },
  { name: 'cost', hint: 'Расход и лимиты (как /usage)' },
  { name: 'stop', hint: 'Остановить текущий ответ' },
  { name: 'skills', hint: 'Список навыков' },
  { name: 'connectors', hint: 'Коннекторы с «Разрешать всегда»; reset — сбросить' },
  { name: 'folders', hint: 'Доверенные папки этого чата; reset — отозвать доступ' },
  { name: 'version', hint: 'Версия панели и обновления' },
]
const commandPattern = /^\/([a-z0-9][a-z0-9-]{0,39})(?:\s+([\s\S]*))?$/
const effortAliases: Record<string, EffortChoice> = {
  low: 'low', medium: 'medium', high: 'high', быстро: 'low', вдумчиво: 'medium', глубоко: 'high',
}

export function useSlash(ctx: SlashContext) {
  const {
    draft, error, activeId, draftsByChat, composer, outgoing, activeChat,
    visibleModels, visibleEfforts, visibleModes, selectedModel, selectedEffort, projectMode,
    projectAvailable, canSeeUsage, instance,
    expireSession, rememberChatSettings, createChat, stopReply, openSettings, loadInstance,
  } = ctx

  const skillList = ref<SkillInfo[]>([])
  let skillsLoadedAt = 0
  const commandNotice = ref('')
  const slashIndex = ref(0)

  async function loadSkills(force = false) {
    if (!force && Date.now() - skillsLoadedAt < 60_000) return
    skillsLoadedAt = Date.now()
    try {
      skillList.value = (await request<{ skills: SkillInfo[] }>('/api/commands')).skills
    } catch (caught) {
      expireSession(caught)
    }
  }

  const slashSuggestions = computed<SlashSuggestion[]>(() => {
    const match = /^\/([a-z0-9-]*)$/.exec(draft.value)
    if (!match) return []
    const prefix = match[1] ?? ''
    return [
      ...panelCommandList,
      ...skillList.value.map(skill => ({
        name: skill.name,
        hint: (skill.builtin ? 'Встроенный навык' : 'Навык') + (skill.description ? ': ' + skill.description : ''),
      })),
    ].filter(item => item.name.startsWith(prefix)).slice(0, 14)
  })
  watch(() => draft.value.startsWith('/'), (slash) => { if (slash) void loadSkills() })
  watch(slashSuggestions, () => { slashIndex.value = 0 })

  function pickSuggestion(item: SlashSuggestion) {
    draft.value = '/' + item.name + ' '
    void nextTick(() => composer.value?.focus())
  }

  /** Стрелки, Tab и Enter в списке подсказок. true — клавиша обработана, дальше её не передавать. */
  function handleSlashKey(event: KeyboardEvent): boolean {
    const suggestions = slashSuggestions.value
    if (!suggestions.length || event.isComposing) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      slashIndex.value = (slashIndex.value + step + suggestions.length) % suggestions.length
      return true
    }
    const selected = suggestions[slashIndex.value] ?? suggestions[0]!
    // Tab всегда дополняет; Enter дополняет, пока имя команды введено не полностью.
    if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && draft.value !== '/' + selected.name)) {
      event.preventDefault()
      pickSuggestion(selected)
      return true
    }
    return false
  }

  /** true — команда обработана панелью (или отклонена); false — отправить как сообщение (навык). */
  async function runSlashCommand(text: string): Promise<boolean> {
    const match = commandPattern.exec(text)
    if (!match) return false
    const name = match[1]!
    const arg = (match[2] ?? '').trim().toLowerCase()
    if (!panelCommandList.some(command => command.name === name)) {
      await loadSkills(true)
      if (skillList.value.some(skill => skill.name === name)) return false
      error.value = `Неизвестная команда /${name}. Список — /help. Чтобы отправить текст, начинающийся с «/», начните его с «//».`
      return true
    }
    const fail = (message: string) => { error.value = message; return true }
    const done = (notice = '') => {
      draft.value = ''
      draftsByChat.delete(activeId.value)
      error.value = ''
      commandNotice.value = notice
      return true
    }
    const busy = 'Дождитесь окончания ответа или остановите его командой /stop.'
    switch (name) {
      case 'help':
        await loadSkills(true)
        return done('Команды панели:\n' + panelCommandList.map(item => '/' + item.name + ' — ' + item.hint).join('\n')
          + (skillList.value.length ? '\n\nНавыки:\n' + skillList.value.map(skill => '/' + skill.name
            + (skill.description ? ' — ' + skill.description : '')).join('\n') : '')
          + '\n\nТекст, начинающийся с «/», отправляйте с двумя слешами: //etc/hosts')
      case 'new':
      case 'clear':
        done()
        await createChat(activeChat.value?.groupId)
        return true
      case 'model': {
        if (outgoing.value) return fail(busy)
        const value = (arg === 'auto' || arg === '' ? '' : arg) as ModelChoice
        if (!visibleModels.value.some(option => option.value === value)) {
          return fail('Модели «' + arg + '» нет или она недоступна учётке. Доступны: '
            + visibleModels.value.map(option => option.value || 'auto').join(', ') + '.')
        }
        selectedModel.value = value
        void rememberChatSettings()
        return done('Модель: ' + (visibleModels.value.find(option => option.value === value)?.label ?? value) + '.')
      }
      case 'effort': {
        if (outgoing.value) return fail(busy)
        const value = effortAliases[arg]
        const option = visibleEfforts.value.find(item => item.value === value)
        if (!option) return fail('Укажите глубину: ' + visibleEfforts.value.map(item => item.value).join(', ') + '.')
        selectedEffort.value = option.value
        void rememberChatSettings()
        return done('Глубина: ' + option.label + '.')
      }
      case 'mode': {
        if (outgoing.value) return fail(busy)
        const value = arg === 'chat' ? '' : arg
        const option = visibleModes.value.find(item => item.value === value)
        if (!option || (value && !projectAvailable.value)) {
          return fail('Режима «' + arg + '» нет или он недоступен. Доступны: '
            + (projectAvailable.value ? visibleModes.value.map(item => item.value || 'chat') : ['chat']).join(', ') + '.')
        }
        projectMode.value = option.value
        void rememberChatSettings()
        return done('Режим: ' + option.label + '.')
      }
      case 'usage':
      case 'cost':
        if (!canSeeUsage.value) return fail('Учётке не разрешено смотреть расход.')
        done()
        openSettings('usage')
        return true
      case 'stop':
        if (!outgoing.value || outgoing.value.chatId !== activeId.value) return done('Сейчас в этом чате нет ответа.')
        done()
        await stopReply()
        return true
      case 'skills':
        await loadSkills(true)
        return done((skillList.value.length
          ? 'Навыки:\n' + skillList.value.map(skill => '/' + skill.name + (skill.builtin ? ' (встроенный)' : '')
            + (skill.description ? ' — ' + skill.description : '')).join('\n')
          : 'Навыков пока нет.')
          + '\n\nСвой навык можно создать командой /skill-creator <что он должен делать> (режим «Сервер»). '
          + 'Навыки хранятся в /opt/claude-workspace/skills/<имя>/SKILL.md, вне сборки и исходников панели.')
      case 'connectors': {
        try {
          if (arg === 'reset') {
            await request('/api/connectors', 'DELETE')
            return done('Разрешения «Разрешать всегда» для коннекторов сброшены: каждый вызов снова будет спрашивать подтверждение.')
          }
          const { allowed } = await request<{ allowed: { server: string; tool: string }[] }>('/api/connectors')
          return done((allowed.length
            ? 'Разрешено всегда:\n' + allowed.map(item => item.server.replace(/^claude\.ai\s+/i, '') + ' → '
              + item.tool.replace(/^mcp__.+?__/, '')).join('\n') + '\n\nСбросить: /connectors reset'
            : 'Ни одному инструменту коннекторов не разрешено работать без подтверждения.')
            + '\n\nКоннекторы подключаются на claude.ai → Настройки → Коннекторы и работают во всех режимах проекта, а в «Обычном чате» — только у администраторов.')
        } catch (caught) {
          if (!expireSession(caught)) error.value = errorText(caught, 'Не удалось получить настройки коннекторов.')
          return true
        }
      }
      case 'folders': {
        const chatPath = '/api/chats/' + encodeURIComponent(activeId.value) + '/folders'
        try {
          if (arg === 'reset') {
            await request(chatPath, 'DELETE')
            return done('Доступ ко всем папкам этого чата отозван. Claude снова попросит разрешение, если папка понадобится.')
          }
          const { folders, area } = await request<{ folders: string[]; area: string | null }>(chatPath)
          return done((folders.length
            ? 'Разрешённые папки этого чата:\n' + folders.join('\n') + '\n\nОтозвать: /folders reset'
            : 'В этом чате пока нет разрешённых папок.')
            + '\n\nВ «Обычном чате» Claude просит доступ к папке, и после вашего «Разрешить» может создавать, править и удалять '
            + 'в ней файлы до конца чата. '
            + (area ? 'Ваши папки — внутри ' + area + '.' : 'Файлы панели и ядро защищены от изменений.'))
        } catch (caught) {
          if (!expireSession(caught)) error.value = errorText(caught, 'Не удалось получить список папок.')
          return true
        }
      }
      case 'version': {
        await loadInstance()
        const info = instance.value
        if (!info) return fail('Не удалось узнать версию панели.')
        return done('Версия панели: ' + info.version + (info.revision ? ' (' + info.revision + ')' : '')
          + (info.update
            ? (info.latest ? '\nПоследняя в репозитории: ' + info.latest + (info.updateAvailable ? ' — доступно обновление (Настройки → «Обновления» или попросите Claude).' : ' — у вас последняя.') : '\nОбновления ещё не проверялись: Настройки → «Обновления».')
            : ''))
      }
    }
    return false
  }

  return { commandNotice, slashIndex, slashSuggestions, pickSuggestion, handleSlashKey, runSlashCommand }
}
