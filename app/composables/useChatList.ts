// Список чатов в левом меню (вынесено из app.vue в 0.9.7, шаг 1.2e): разделы и закреплённые, поиск,
// меню «⋯», закрепление, перенос в группу, группы, перетаскивание, свёртывание меню.
// Общие данные (чаты, группы, открытое меню) остаются в app.vue и приходят сюда через контекст.
// Удаление чата осталось в app.vue: оно чистит черновики, режимы и открытый чат.
import { computed, nextTick, ref, watch } from 'vue'
import { errorText, request } from '~/utils/api'
import type { ConfirmState } from '~/utils/confirm'
import type { NamePrompt } from '~/utils/name-dialog'

export type ChatGroup = { id: string; name: string }
export type ChatMenu = { kind: 'chat' | 'group' | 'agent'; id: string; moving?: boolean }
export type GroupNameState = { kind: 'group-create' | 'group-rename'; id: string }
/** Что нужно списку от чата; в app.vue это полный тип Chat. */
export type ListChat = { id: string; groupId?: string | null; pinned?: boolean }
export type ChatSection<C extends ListChat = ListChat> = { id: string; name: string; chats: C[] }

type Value<T> = { value: T }
type Get<T> = { readonly value: T }

/** Что список берёт из app.vue. Имена совпадают с именами в app.vue. */
export type ChatListContext<C extends ListChat> = {
  chats: Value<C[]>
  groups: Value<ChatGroup[]>
  collapsedGroups: Value<string[]>
  chatMenu: Value<ChatMenu | null>
  sidebarOpen: Value<boolean>
  sidebarCollapsed: Value<boolean>
  error: Value<string>
  nameDialog: Get<{ open: (prompt: NamePrompt) => Promise<void> } | null>
  /** В app.vue — число, растёт при выходе; результат запроса после выхода не применяется. */
  workspaceVersion: () => number
  expireSession: (caught: unknown) => boolean
  openConfirm: (state: ConfirmState) => void
}

export function useChatList<C extends ListChat>(ctx: ChatListContext<C>) {
  const {
    chats, groups, collapsedGroups, chatMenu, sidebarOpen, sidebarCollapsed, error,
    nameDialog, workspaceVersion, expireSession, openConfirm,
  } = ctx

  const dragChatId = ref('')
  const dropTarget = ref<string | null>(null)

  // Закреплённые, затем группы по алфавиту, затем «Без группы». Без групп — один общий список, как раньше.
  const pinnedSection = 'pinned'
  const chatSections = computed<ChatSection<C>[]>(() => {
    const known = new Set(groups.value.map(group => group.id))
    const unpinned = chats.value.filter(chat => !chat.pinned)
    const sections: ChatSection<C>[] = groups.value.map(group => ({
      id: group.id,
      name: group.name,
      chats: unpinned.filter(chat => chat.groupId === group.id),
    }))
    const loose = unpinned.filter(chat => !chat.groupId || !known.has(chat.groupId))
    if (loose.length || !sections.length) sections.push({ id: '', name: sections.length ? 'Без группы' : 'Чаты', chats: loose })
    const pinned = chats.value.filter(chat => chat.pinned)
    if (pinned.length) sections.unshift({ id: pinnedSection, name: 'Закреплённые', chats: pinned })
    return sections
  })

  // Ползунок в левой панели показывается только во время прокрутки и гаснет после паузы.
  const scrollbarTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()
  function onSidebarScroll(event: Event) {
    // Меню «⋯» стоит на месте экрана (position: fixed), поэтому при прокрутке списка закрываем его.
    if (chatMenu.value && !(event.target instanceof Element && event.target.matches('.item-menu'))) chatMenu.value = null
    const list = event.currentTarget as HTMLElement
    list.classList.add('is-scrolling')
    clearTimeout(scrollbarTimers.get(list))
    scrollbarTimers.set(list, setTimeout(() => list.classList.remove('is-scrolling'), 900))
  }

  // ---------- Левое меню ----------

  const narrowScreen = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 730px)').matches

  function toggleSidebar() {
    if (narrowScreen()) sidebarOpen.value = !sidebarOpen.value
    else sidebarCollapsed.value = !sidebarCollapsed.value
  }

  function toggleGroup(id: string) {
    collapsedGroups.value = collapsedGroups.value.includes(id)
      ? collapsedGroups.value.filter(item => item !== id)
      : [...collapsedGroups.value, id]
  }

  function toggleChatMenu(kind: ChatMenu['kind'], id: string) {
    const current = chatMenu.value
    chatMenu.value = current && current.kind === kind && current.id === id ? null : { kind, id }
  }

  // Меню у нижних строк не должно обрезаться краем списка: ставим его поверх, при нехватке места — вверх.
  watch(chatMenu, async () => {
    await nextTick()
    const menu = document.querySelector<HTMLElement>('.sidebar .item-menu')
    const trigger = menu?.parentElement?.querySelector<HTMLElement>('.item-menu-trigger')
    if (!menu || !trigger) return
    Object.assign(menu.style, { position: 'fixed', top: '0px', left: '0px', right: 'auto' })
    // Точка отсчёта fixed на телефоне — выдвижная панель, а не окно: учитываем сдвиг.
    const origin = menu.getBoundingClientRect()
    const anchor = trigger.getBoundingClientRect()
    const below = anchor.bottom + 4
    const top = below + origin.height > window.innerHeight - 8 ? Math.max(8, anchor.top - origin.height - 4) : below
    menu.style.top = top - origin.top + 'px'
    menu.style.left = Math.max(8, anchor.right - origin.width) - origin.left + 'px'
  })

  async function togglePin(chatId: string) {
    chatMenu.value = null
    const chat = chats.value.find(item => item.id === chatId)
    if (!chat) return
    const version = workspaceVersion()
    const pinned = !chat.pinned
    chats.value = chats.value.map(item => item.id === chatId ? { ...item, pinned } : item)
    try {
      await request('/api/chats/' + encodeURIComponent(chatId), 'PATCH', { pinned })
    } catch (caught) {
      if (version !== workspaceVersion() || expireSession(caught)) return
      chats.value = chats.value.map(item => item.id === chatId ? { ...item, pinned: !pinned } : item)
      error.value = errorText(caught, 'Не удалось закрепить чат.')
    }
  }

  // ---------- Поиск по чатам ----------

  const searchQuery = ref('')
  const searchResults = ref<Array<{ chatId: string; snippet: string }>>([])
  const searchBusy = ref(false)
  const searching = computed(() => searchQuery.value.trim().length >= 2)
  const foundChats = computed(() => searchResults.value.flatMap((result) => {
    const chat = chats.value.find(item => item.id === result.chatId)
    return chat ? [{ chat, snippet: result.snippet }] : []
  }))
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  let searchVersion = 0

  watch(searchQuery, (value) => {
    clearTimeout(searchTimer)
    const version = ++searchVersion
    searchResults.value = []
    searchBusy.value = value.trim().length >= 2
    if (!searchBusy.value) return
    searchTimer = setTimeout(async () => {
      try {
        const { results } = await request<{ results: Array<{ chatId: string; snippet: string }> }>('/api/chats/search?q=' + encodeURIComponent(value.trim()))
        if (version === searchVersion) searchResults.value = results
      } catch (caught) {
        if (version === searchVersion && !expireSession(caught)) error.value = errorText(caught, 'Поиск не удался.')
      } finally {
        if (version === searchVersion) searchBusy.value = false
      }
    }, 250)
  })

  function closeChatMenu(event?: Event) {
    if (!chatMenu.value) return
    // composedPath, а не target.closest: Vue может успеть убрать нажатую кнопку из DOM.
    const path = event?.composedPath() ?? []
    if (path.some(node => node instanceof Element && node.matches('.item-menu, .item-menu-trigger'))) return
    chatMenu.value = null
  }

  async function moveChatTo(chatId: string, groupId: string | null) {
    chatMenu.value = null
    const chat = chats.value.find(item => item.id === chatId)
    if (!chat || (chat.groupId ?? null) === groupId) return
    const version = workspaceVersion()
    const previous = chat.groupId ?? null
    // Переносим сразу, при ошибке возвращаем на место.
    chats.value = chats.value.map(item => item.id === chatId ? { ...item, groupId } : item)
    try {
      await request('/api/chats/' + encodeURIComponent(chatId), 'PATCH', { groupId })
    } catch (caught) {
      if (version !== workspaceVersion() || expireSession(caught)) return
      chats.value = chats.value.map(item => item.id === chatId ? { ...item, groupId: previous } : item)
      error.value = 'Не удалось перенести чат. Попробуйте ещё раз.'
    }
  }

  // ---------- Группы ----------

  function openNameDialog(state: GroupNameState, initial = '') {
    chatMenu.value = null
    const create = state.kind === 'group-create'
    void nameDialog.value?.open({
      title: create ? 'Новая группа' : 'Переименовать группу',
      label: 'Название группы',
      hint: 'До 60 символов.' + (create && state.id ? ' Чат сразу будет перенесён в эту группу.' : ''),
      initial,
      limit: 60,
      maxlength: 200,
      submitLabel: create ? 'Создать' : 'Сохранить',
      badRequestText: 'Проверьте название или количество групп (не больше 100).',
      failText: 'Не удалось сохранить группу. Попробуйте ещё раз.',
      save: name => saveGroupName(state, name),
    })
  }

  // Ошибку бросаем наружу — её покажет NameDialog (и при 401 вызовет expireSession).
  async function saveGroupName(state: GroupNameState, name: string) {
    const version = workspaceVersion()
    if (state.kind === 'group-create') {
      const { group } = await request<{ group: ChatGroup }>('/api/groups', 'POST', { name })
      if (version !== workspaceVersion()) return
      groups.value = [...groups.value, group].sort((a, b) => a.name.localeCompare(b.name, 'ru'))
      // Если меню вызвали у чата — сразу переносим его в новую группу.
      if (state.id) await moveChatTo(state.id, group.id)
    } else {
      const { group } = await request<{ group: ChatGroup }>('/api/groups/' + encodeURIComponent(state.id), 'PATCH', { name })
      if (version !== workspaceVersion()) return
      groups.value = groups.value.map(item => item.id === group.id ? group : item)
        .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    }
  }

  function askDeleteGroup(groupId: string) {
    chatMenu.value = null
    const group = groups.value.find(item => item.id === groupId)
    if (!group) return
    const count = chats.value.filter(chat => chat.groupId === groupId).length
    openConfirm({
      title: 'Удалить группу?',
      text: count
        ? `Группа «${group.name}» будет удалена. Её чаты (${count}) не удаляются, а переходят в «Без группы».`
        : `Группа «${group.name}» будет удалена.`,
      confirmLabel: 'Удалить группу',
      run: async () => {
        await request('/api/groups/' + encodeURIComponent(groupId), 'DELETE')
        groups.value = groups.value.filter(item => item.id !== groupId)
        chats.value = chats.value.map(chat => chat.groupId === groupId ? { ...chat, groupId: null } : chat)
        collapsedGroups.value = collapsedGroups.value.filter(item => item !== groupId)
      },
    })
  }

  // ---------- Перетаскивание чата в группу ----------

  function onChatDragStart(event: DragEvent, chatId: string) {
    dragChatId.value = chatId
    event.dataTransfer?.setData('text/plain', chatId)
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  }

  function onSectionDragOver(event: DragEvent, sectionId: string) {
    if (!dragChatId.value || sectionId === pinnedSection) return
    event.preventDefault()
    dropTarget.value = sectionId
  }

  function onSectionDrop(sectionId: string) {
    const chatId = dragChatId.value
    dragChatId.value = ''
    dropTarget.value = null
    if (chatId && sectionId !== pinnedSection) void moveChatTo(chatId, sectionId || null)
  }

  function onChatDragEnd() {
    dragChatId.value = ''
    dropTarget.value = null
  }

  return {
    pinnedSection,
    chatSections,
    onSidebarScroll,
    toggleSidebar,
    toggleGroup,
    toggleChatMenu,
    togglePin,
    searchQuery,
    searchBusy,
    searching,
    foundChats,
    closeChatMenu,
    moveChatTo,
    openNameDialog,
    askDeleteGroup,
    dragChatId,
    dropTarget,
    onChatDragStart,
    onSectionDragOver,
    onSectionDrop,
    onChatDragEnd,
  }
}
