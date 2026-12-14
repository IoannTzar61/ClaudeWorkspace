<script setup lang="ts">
import type { SidebarContext } from '~/utils/sidebar'

// Левое меню: чаты, группы, агенты, поиск. Данные и действия живут в app.vue и useChatList,
// сюда приходят одним объектом (он не меняется, поэтому его можно разобрать один раз).
const props = defineProps<{ ctx: SidebarContext }>()
const {
  pinnedSection, chatSections, onSidebarScroll, toggleSidebar, toggleGroup, toggleChatMenu,
  togglePin, searchQuery, searchBusy, searching, foundChats, moveChatTo,
  openNameDialog, askDeleteGroup, dragChatId, dropTarget, onChatDragStart, onSectionDragOver,
  onSectionDrop, onChatDragEnd, chats, groups, collapsedGroups, chatMenu,
  sidebarOpen, activeId, createBusy, listLoading, instance, currentUser,
  serverLock, outgoing, browserAllowed, browserWindow, agents, agentsOpen,
  expandedAgents, selectChat, createChat, formatDate, openAgent, startAgent,
  openAgentEditor, askDeleteAgent, chatsOfAgent, toggleAgentChats, makeMainChat, agentModeLabel,
  agentById, isMainChat, runOf, openRenameChat, chatIsBusy, askDeleteChat,
  openSettings, openConnectionSettings, signOut,
} = props.ctx
</script>

<template>
  <aside id="chat-sidebar" class="sidebar" :class="{ 'sidebar-open': sidebarOpen }" aria-label="Рабочее пространство">
    <div class="sidebar-top">
      <div class="brand" aria-label="Claude Workspace">
        <span class="brand-mark"><BrandMark /></span>
        <span class="brand-word"><span><strong>Claude</strong> Workspace</span><small>рабочее пространство</small></span>
      </div>
      <button class="sidebar-hide" type="button" title="Скрыть меню (Ctrl+B)" aria-label="Скрыть меню" @click="toggleSidebar">«</button>
    </div>
    <div class="new-chat-row">
      <button class="button new-chat" type="button" :disabled="createBusy" @click="createChat()">
        <span aria-hidden="true">+</span>
        {{ createBusy ? 'Создаём чат…' : 'Новый чат' }}
      </button>
      <button class="new-group" type="button" title="Новая группа" aria-label="Новая группа" @click="openNameDialog({ kind: 'group-create', id: '' })">
        <span aria-hidden="true">⊞</span>
      </button>
    </div>
    <div class="chat-search">
      <label for="chat-search" class="sr-only">Поиск по чатам</label>
      <input id="chat-search" v-model="searchQuery" type="search" maxlength="100" placeholder="Поиск по чатам…" autocomplete="off" @keydown.esc="searchQuery = ''">
    </div>
    <nav v-if="searching" class="chat-list" aria-label="Результаты поиска" @scroll.passive="onSidebarScroll">
      <p v-if="searchBusy" class="sidebar-note" role="status">Ищем…</p>
      <p v-else-if="!foundChats.length" class="sidebar-note" role="status">Ничего не найдено.</p>
      <ul v-else>
        <li v-for="found in foundChats" :key="found.chat.id" class="chat-item">
          <button class="chat-link" :class="{ 'chat-link-active': activeId === found.chat.id }" type="button" @click="selectChat(found.chat.id)">
            <span class="chat-link-title">{{ found.chat.title }}</span>
            <span class="chat-link-date">{{ found.snippet || formatDate(found.chat.updatedAt) }}</span>
          </button>
        </li>
      </ul>
    </nav>
    <section v-show="!searching" class="agent-list" aria-labelledby="agents-title" @scroll.passive="onSidebarScroll">
      <div class="section-head">
        <button class="section-toggle" type="button" :aria-expanded="agentsOpen" @click="agentsOpen = !agentsOpen">
          <span class="section-caret" aria-hidden="true">{{ agentsOpen ? '▾' : '▸' }}</span>
          <span id="agents-title" class="section-name">Агенты</span>
          <span class="section-count">{{ agents.length }}</span>
        </button>
        <button class="item-menu-trigger agent-add" type="button" title="Новый агент" aria-label="Новый агент" @click="openAgentEditor()">+</button>
      </div>
      <ul v-if="agentsOpen">
        <li v-if="!agents.length" class="sidebar-note section-empty">Агент — это сохранённая инструкция с режимом и моделью. Нажмите «+».</li>
        <li v-for="agent in agents" :key="agent.id">
          <div class="chat-item agent-item">
          <button
            class="chat-link agent-link"
            type="button"
            :disabled="createBusy"
            :title="(agent.description || agent.name) + ' · ' + agentModeLabel(agent.mode) + ' · открыть основной чат'"
            @click="openAgent(agent)"
          >
            <span class="chat-link-title"><span class="agent-icon" aria-hidden="true">{{ agent.icon }}</span>{{ agent.name }}</span>
            <span class="chat-link-date">{{ agentModeLabel(agent.mode) }}</span>
          </button>
          <div class="item-menu-wrap chat-menu-wrap">
            <button
              class="item-menu-trigger"
              :class="{ 'item-menu-open': chatMenu?.kind === 'agent' && chatMenu.id === agent.id }"
              type="button"
              :aria-label="'Действия с агентом ' + agent.name"
              :aria-expanded="chatMenu?.kind === 'agent' && chatMenu.id === agent.id"
              @click="toggleChatMenu('agent', agent.id)"
            >⋯</button>
            <div v-if="chatMenu?.kind === 'agent' && chatMenu.id === agent.id" class="item-menu" role="menu">
              <button type="button" role="menuitem" @click="startAgent(agent)">Новый чат с агентом</button>
              <button type="button" role="menuitem" @click="openAgentEditor(agent)">Изменить</button>
              <button type="button" role="menuitem" @click="openAgentEditor(agent, true)">Копировать</button>
              <button type="button" role="menuitem" class="item-menu-danger" @click="askDeleteAgent(agent)">Удалить</button>
            </div>
          </div>
          <button
            v-if="chatsOfAgent(agent).length"
            type="button"
            class="agent-expand"
            :aria-expanded="expandedAgents.includes(agent.id)"
            :aria-label="'Чаты агента ' + agent.name + ': ' + chatsOfAgent(agent).length"
            title="Чаты агента"
            @click="toggleAgentChats(agent.id)"
          >{{ expandedAgents.includes(agent.id) ? '▾' : '▸' }} {{ chatsOfAgent(agent).length }}</button>
          </div>
          <ul v-if="expandedAgents.includes(agent.id)" class="agent-chats">
            <li v-for="chat in chatsOfAgent(agent)" :key="chat.id">
              <button type="button" class="agent-chat" :class="{ 'chat-link-active': activeId === chat.id }" :title="chat.title" @click="selectChat(chat.id)">
                <span class="agent-chat-title">{{ chat.title }}</span>
                <small>{{ formatDate(chat.updatedAt) }}</small>
              </button>
              <span v-if="agent.mainChatId === chat.id" class="agent-pin" title="Основной чат агента" aria-label="Основной чат">📌</span>
              <button v-else type="button" class="agent-pin agent-pin-set" title="Сделать основным" :aria-label="'Сделать основным: ' + chat.title" @click="makeMainChat(agent.id, chat.id)">📌</button>
            </li>
          </ul>
        </li>
      </ul>
    </section>
    <nav v-show="!searching" class="chat-list" aria-label="Чаты" @scroll.passive="onSidebarScroll">
      <p v-if="listLoading && !chats.length" class="sidebar-note" role="status">Загружаем чаты…</p>
      <p v-else-if="!chats.length && !groups.length" class="sidebar-note">Здесь появятся ваши чаты.</p>
      <template v-else>
      <section
        v-for="section in chatSections"
        :key="section.id || 'loose'"
        class="chat-section"
        :class="{ 'chat-section-drop': dragChatId && dropTarget === section.id }"
        @dragover="onSectionDragOver($event, section.id)"
        @dragleave.self="dropTarget = null"
        @drop.prevent="onSectionDrop(section.id)"
      >
        <div class="section-head">
          <button
            v-if="section.id && section.id !== pinnedSection"
            class="section-toggle"
            type="button"
            :aria-expanded="!collapsedGroups.includes(section.id)"
            @click="toggleGroup(section.id)"
          >
            <span class="section-caret" aria-hidden="true">{{ collapsedGroups.includes(section.id) ? '▸' : '▾' }}</span>
            <span class="section-name">{{ section.name }}</span>
            <span class="section-count">{{ section.chats.length }}</span>
          </button>
          <p v-else class="section-label">{{ section.name.toUpperCase() }}</p>
          <div v-if="section.id && section.id !== pinnedSection" class="item-menu-wrap">
            <button
              class="item-menu-trigger"
              type="button"
              :aria-label="'Действия с группой ' + section.name"
              :aria-expanded="chatMenu?.kind === 'group' && chatMenu.id === section.id"
              @click="toggleChatMenu('group', section.id)"
            >⋯</button>
            <div v-if="chatMenu?.kind === 'group' && chatMenu.id === section.id" class="item-menu" role="menu">
              <button type="button" role="menuitem" @click="createChat(section.id)">Новый чат в группе</button>
              <button type="button" role="menuitem" @click="openNameDialog({ kind: 'group-rename', id: section.id }, section.name)">Переименовать</button>
              <button type="button" role="menuitem" class="item-menu-danger" @click="askDeleteGroup(section.id)">Удалить группу</button>
            </div>
          </div>
        </div>
        <ul v-if="!section.id || !collapsedGroups.includes(section.id)">
          <li v-if="section.id && !section.chats.length" class="sidebar-note section-empty">Пусто. Перетащите сюда чат.</li>
          <li
            v-for="chat in section.chats"
            :key="chat.id"
            class="chat-item"
            :class="{ 'chat-item-dragging': dragChatId === chat.id }"
            draggable="true"
            @dragstart="onChatDragStart($event, chat.id)"
            @dragend="onChatDragEnd"
          >
            <button
              class="chat-link"
              :class="{ 'chat-link-active': activeId === chat.id }"
              :aria-current="activeId === chat.id ? 'page' : undefined"
              type="button"
              @click="selectChat(chat.id)"
            >
              <span class="chat-link-title">
                <span
                  v-if="chat.serverAccess"
                  class="chat-server-badge"
                  :class="{ 'chat-server-badge-live': serverLock?.chatId === chat.id }"
                  :title="serverLock?.chatId === chat.id
                    ? 'Сейчас работает с сервером (монопольно): другие чаты ждут'
                    : 'В этом чате был доступ к серверу (команды от root)'"
                  aria-label="Доступ к серверу"
                >⚡</span><span
                  v-if="runOf(chat.id) || outgoing?.chatId === chat.id"
                  class="chat-run-badge"
                  :class="{ 'chat-run-badge-ask': runOf(chat.id)?.awaitingApproval }"
                  :title="runOf(chat.id)?.awaitingApproval ? 'Claude ждёт вашего подтверждения'
                    : (runOf(chat.id)?.background || (outgoing?.chatId === chat.id && outgoing?.background))
                      ? 'Ответ идёт в фоне на сервере' : 'Claude отвечает'"
                  :aria-label="runOf(chat.id)?.awaitingApproval ? 'Ждёт подтверждения' : 'Идёт ответ'"
                >{{ runOf(chat.id)?.awaitingApproval ? '?' : '●' }}</span><span
                  v-if="agentById(chat.agentId) && !chat.title.startsWith(agentById(chat.agentId)!.icon)"
                  class="agent-icon"
                  :title="'Агент «' + agentById(chat.agentId)!.name + '»'"
                >{{ agentById(chat.agentId)!.icon }}</span><span v-if="isMainChat(chat)" class="agent-icon" title="Основной чат агента">📌</span>{{ chat.title }}
              </span>
              <span class="chat-link-date">{{ formatDate(chat.updatedAt) }}</span>
            </button>
            <div class="item-menu-wrap chat-menu-wrap">
              <button
                class="item-menu-trigger"
                :class="{ 'item-menu-open': chatMenu?.kind === 'chat' && chatMenu.id === chat.id }"
                type="button"
                :aria-label="'Действия с чатом ' + chat.title"
                :aria-expanded="chatMenu?.kind === 'chat' && chatMenu.id === chat.id"
                @click="toggleChatMenu('chat', chat.id)"
              >⋯</button>
              <div v-if="chatMenu?.kind === 'chat' && chatMenu.id === chat.id" class="item-menu" role="menu">
                <template v-if="!chatMenu?.moving">
                  <button type="button" role="menuitem" @click="togglePin(chat.id)">{{ chat.pinned ? 'Открепить' : 'Закрепить наверху' }}</button>
                  <button v-if="agentById(chat.agentId) && !isMainChat(chat)" type="button" role="menuitem" @click="makeMainChat(chat.agentId!, chat.id)">Сделать основным для агента</button>
                  <button type="button" role="menuitem" @click="openRenameChat(chat.id)">Переименовать</button>
                  <button type="button" role="menuitem" @click="chatMenu = { kind: 'chat', id: chat.id, moving: true }">Переместить в группу ›</button>
                  <button type="button" role="menuitem" class="item-menu-danger" :disabled="chatIsBusy(chat.id)" @click="askDeleteChat(chat.id)">Удалить</button>
                </template>
                <template v-else>
                  <button type="button" role="menuitem" class="item-menu-back" @click="chatMenu = { kind: 'chat', id: chat.id }">‹ Назад</button>
                  <button
                    v-for="group in groups"
                    :key="group.id"
                    type="button"
                    role="menuitem"
                    :disabled="chat.groupId === group.id"
                    @click="moveChatTo(chat.id, group.id)"
                  >{{ group.name }}</button>
                  <button v-if="chat.groupId" type="button" role="menuitem" @click="moveChatTo(chat.id, null)">Без группы</button>
                  <button type="button" role="menuitem" @click="openNameDialog({ kind: 'group-create', id: chat.id })">+ Новая группа…</button>
                </template>
              </div>
            </div>
          </li>
        </ul>
      </section>
      </template>
    </nav>
    <button
      v-if="instance?.update && (instance.updateAvailable || instance.operation?.state === 'running')"
      class="update-badge"
      type="button"
      aria-haspopup="dialog"
      @click="openSettings('updates')"
    >
      <span aria-hidden="true">⬆</span>
      {{ instance.operation?.state === 'running' ? 'Идёт обновление…' : 'Доступна версия ' + instance.latest }}
    </button>
    <footer class="sidebar-footer">
      <span class="account-mark" aria-hidden="true">{{ (currentUser?.displayName || 'W').slice(0, 1).toUpperCase() }}</span>
      <span class="account-label" :title="currentUser ? currentUser.username : ''">{{ currentUser?.displayName || 'Рабочий сеанс' }}</span>
      <div class="sidebar-tools" role="toolbar" aria-label="Инструменты панели">
        <button
          v-if="browserAllowed"
          class="sidebar-tool"
          type="button"
          aria-haspopup="dialog"
          aria-label="Браузер сервера"
          data-tip="Браузер сервера · тот же IP, что у Claude"
          @click="browserWindow?.open()"
        ><span aria-hidden="true">🌐</span></button>
        <button
          class="sidebar-tool"
          type="button"
          aria-haspopup="dialog"
          aria-label="Настройки"
          data-tip="Настройки"
          @click="openConnectionSettings"
        ><span aria-hidden="true">⚙</span></button>
        <button
          class="sidebar-tool"
          type="button"
          aria-label="Выйти"
          data-tip="Выйти из панели"
          @click="signOut"
        ><span aria-hidden="true">⏻</span></button>
      </div>
    </footer>
    <MadeBy class="sidebar-made-by" />
  </aside>
</template>

<style scoped>
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
/* ---------- Левое меню: компактные кнопки внизу с подсказками ---------- */
.sidebar-tools { display: flex; flex: none; gap: 4px; }
.sidebar-tool {
  position: relative; display: grid; place-items: center; width: 32px; height: 32px; padding: 0;
  border: 1px solid var(--sb-line); border-radius: 8px; background: transparent;
  color: var(--sidebar-ink); font-size: .98rem; line-height: 1;
}
.sidebar-tool:hover, .sidebar-tool:focus-visible { border-color: var(--sidebar-muted); background: var(--sb-hover); }
.sidebar-tool::after {
  content: attr(data-tip); position: absolute; z-index: 8; right: 0; bottom: calc(100% + 8px);
  padding: 5px 8px; border: 1px solid var(--sb-line); border-radius: 6px; background: var(--sb-menu);
  color: var(--sidebar-ink); box-shadow: 0 6px 18px #0000004d; font-size: .76rem; white-space: nowrap;
  opacity: 0; pointer-events: none; transform: translateY(3px); transition: opacity .12s ease .2s, transform .12s ease .2s;
}
.sidebar-tool:hover::after, .sidebar-tool:focus-visible::after { opacity: 1; transform: none; }
.account-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (pointer: coarse) {
  .sidebar-tool { width: 40px; height: 40px; }
}
</style>
