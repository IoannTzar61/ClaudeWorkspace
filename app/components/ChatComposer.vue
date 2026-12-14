<script setup lang="ts">
import type { ComposerContext } from '~/utils/composer'

// Поле ввода: подсказки «/», вложения, режим, модель и глубина, кнопки «Отправить», «В фон», «Стоп».
// Данные и действия живут в app.vue и useSlash, сюда приходят одним объектом (он не меняется,
// поэтому его можно разобрать один раз). Ссылки на textarea и input файла — общие с app.vue.
const props = defineProps<{ ctx: ComposerContext }>()
const {
  commandNotice, slashSuggestions, slashIndex, pickSuggestion, sendMessage, pendingFiles, pendingLabel,
  pendingPercent, uploadNote, outgoing, removePending, composer, draft, messageLimit, waitingApprovalChat, onComposerKey,
  onComposerPaste, fileInput, onFilePick, filesPerMessage, cloudAllowed, openCloud, openServerFiles, projectAvailable,
  projectMode, projectNote, rememberChatSettings, visibleModes, selectedModel, modelHint, visibleBaseModels,
  providerModelOptions, assistant, selectedEffort, visibleEfforts, activeId, backgroundBusy, stopBusy,
  sendToBackground, stopReply, canSend, selectChat, uploading, serverBusyNote, dailyLimitNote,
} = props.ctx
</script>

<template>
  <div class="composer-container">
    <div v-if="commandNotice" class="command-notice" role="status">
      <pre>{{ commandNotice }}</pre>
      <button type="button" class="pending-remove" aria-label="Закрыть" @click="commandNotice = ''">×</button>
    </div>
    <ul v-if="slashSuggestions.length" class="slash-suggestions" role="listbox" aria-label="Команды">
      <li
        v-for="(item, index) in slashSuggestions"
        :key="item.name"
        role="option"
        :aria-selected="index === slashIndex"
        :class="{ active: index === slashIndex }"
        @mousedown.prevent="pickSuggestion(item)"
      >
        <strong>/{{ item.name }}</strong> <span>{{ item.hint }}</span>
      </li>
    </ul>
    <form class="composer" @submit.prevent="sendMessage">
      <ul v-if="pendingFiles.length" class="pending-files" aria-label="Приложенные файлы">
        <li v-for="file in pendingFiles" :key="file.key" class="pending-file" :class="'pending-' + file.status">
          <img v-if="file.preview" :src="file.preview" alt="">
          <span v-else class="pending-icon" aria-hidden="true">📄</span>
          <span class="pending-meta">
            <span class="pending-name" :title="file.name">{{ file.name }}</span>
            <span class="pending-state" :title="pendingLabel(file)">{{ pendingLabel(file) }}</span>
            <span
              v-if="file.status === 'uploading'"
              class="pending-progress"
              :class="{ 'pending-progress-busy': pendingPercent(file) === null }"
              role="progressbar"
              :aria-label="'Загрузка ' + file.name"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="pendingPercent(file) ?? undefined"
            ><span :style="pendingPercent(file) === null ? undefined : { width: pendingPercent(file) + '%' }"></span></span>
          </span>
          <button type="button" class="pending-remove" :aria-label="'Убрать ' + file.name" :disabled="Boolean(outgoing)" @click="removePending(file)">×</button>
        </li>
      </ul>
      <label for="composer-input" class="sr-only">Сообщение для Claude</label>
      <textarea
        id="composer-input"
        ref="composer"
        v-model="draft"
        rows="2"
        :maxlength="messageLimit"
        placeholder="Сообщение для Claude…"
        :aria-describedby="waitingApprovalChat ? 'project-note' : 'composer-help project-note'"
        @keydown="onComposerKey"
        @paste="onComposerPaste"
      ></textarea>
      <div class="composer-toolbar">
        <input ref="fileInput" class="sr-only" type="file" multiple tabindex="-1" aria-hidden="true" @change="onFilePick">
        <button
          type="button"
          class="attach-button"
          title="Приложить файлы. Скриншот можно вставить Ctrl+V, файлы — перетащить в окно"
          aria-label="Приложить файлы"
          :disabled="Boolean(outgoing) || pendingFiles.length >= filesPerMessage"
          @click="fileInput?.click()"
        >📎</button>
        <button
          type="button"
          class="attach-button"
          title="Приложить файл, который уже есть на сервере: прошлые вложения или ваша папка"
          aria-label="Приложить файл с сервера"
          :disabled="Boolean(outgoing) || pendingFiles.length >= filesPerMessage"
          @click="openServerFiles()"
        >🗂</button>
        <button
          v-if="cloudAllowed"
          type="button"
          class="attach-button"
          title="Приложить файл из облачного диска"
          aria-label="Приложить файл из облака"
          :disabled="Boolean(outgoing) || pendingFiles.length >= filesPerMessage"
          @click="openCloud({ kind: 'attach' })"
        >☁</button>
        <div class="composer-selects">
          <template v-if="projectAvailable">
            <label for="project-mode" class="sr-only">Режим работы Claude</label>
            <select
              id="project-mode"
              v-model="projectMode"
              class="chip-select"
              :class="'mode-' + (projectMode || 'chat')"
              :disabled="Boolean(outgoing)"
              :title="projectNote || 'Режим работы Claude'"
              @change="rememberChatSettings"
            >
              <option v-for="option in visibleModes" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </template>
          <label for="model-choice" class="sr-only">Модель Claude</label>
          <select id="model-choice" v-model="selectedModel" class="chip-select" :disabled="Boolean(outgoing)" :title="modelHint" @change="rememberChatSettings">
            <option v-for="option in visibleBaseModels" :key="option.value" :value="option.value">{{ option.label }}</option>
            <optgroup v-if="providerModelOptions.length" :label="'Сервис ' + (assistant?.provider ?? '')">
              <option v-for="option in providerModelOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </optgroup>
          </select>
          <label for="effort-choice" class="sr-only">Уровень вовлечённости</label>
          <select id="effort-choice" v-model="selectedEffort" class="chip-select" :disabled="Boolean(outgoing)" title="Сколько Claude думает перед ответом" @change="rememberChatSettings">
            <option v-for="option in visibleEfforts" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
        </div>
        <button
          v-if="outgoing && outgoing.chatId === activeId && !outgoing.background"
          class="button background-button"
          type="button"
          :disabled="backgroundBusy || stopBusy"
          title="Ответ доработает на сервере, даже если закрыть вкладку или выключить компьютер"
          @click="sendToBackground"
        >
          <span aria-hidden="true">⇩</span> {{ backgroundBusy ? 'Переводим…' : 'В фон' }}
        </button>
        <button v-if="outgoing && outgoing.chatId === activeId" class="button stop-button" type="button" :disabled="stopBusy" @click="stopReply">
          <span aria-hidden="true">■</span> {{ stopBusy ? 'Останавливаем…' : 'Стоп' }}
        </button>
        <button v-else class="button send-button" type="submit" :disabled="!canSend" :title="uploading ? 'Дождитесь загрузки файлов' : 'Отправить (Enter)'">Отправить <span aria-hidden="true">↑</span></button>
      </div>
    </form>
    <div class="composer-hint">
      <button v-if="waitingApprovalChat" type="button" class="project-return" @click="selectChat(waitingApprovalChat)">Перейти к подтверждению</button>
      <span v-else-if="outgoing?.background && outgoing.chatId === activeId" id="composer-help" class="background-note" role="status">
        ⇩ Ответ идёт в фоне на сервере: можно закрыть вкладку или перезагрузить компьютер. Когда вернётесь, откройте этот чат — результат будет здесь.
      </span>
      <span v-else id="composer-help">{{ outgoing ? 'Claude отвечает… Если нужно закрыть браузер — нажмите «В фон».' : uploading ? uploadNote : 'Enter — отправить · Shift+Enter — новая строка · Ctrl+V — скриншот · / — команды' }}</span>
      <span v-if="projectNote" id="project-note" :class="{ 'project-note-danger': projectMode === 'auto-full' }">{{ projectNote }}</span>
      <span v-if="serverBusyNote" class="server-busy-note" role="status">{{ serverBusyNote }}</span>
      <span
        v-if="draft.length > messageLimit * 0.75"
        class="char-counter"
        :class="{ 'char-counter-full': draft.length >= messageLimit }"
        aria-live="polite"
      >{{ draft.length.toLocaleString('ru-RU') }} / {{ messageLimit.toLocaleString('ru-RU') }}</span>
      <span v-if="dailyLimitNote" class="char-counter">{{ dailyLimitNote }}</span>
    </div>
  </div>
</template>

<style scoped>
.project-return {
  min-height: 36px;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--good-ink);
  font: inherit;
  font-size: .82rem;
  text-align: left;
  text-decoration: underline;
}
.command-notice {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  max-width: 860px;
  margin: 0 auto 8px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}
.command-notice pre { flex: 1; margin: 0; white-space: pre-wrap; font: inherit; font-size: .88rem; max-height: 40vh; overflow: auto; }
.slash-suggestions {
  max-width: 860px;
  max-height: 260px;
  margin: 0 auto 6px;
  padding: 4px;
  overflow: auto;
  list-style: none;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}
.slash-suggestions li { padding: 5px 8px; border-radius: 6px; cursor: pointer; font-size: .88rem; }
.slash-suggestions li span { color: var(--muted, inherit); opacity: .8; }
.slash-suggestions li.active, .slash-suggestions li:hover { background: var(--soft); }
/* Загрузка файла: полоска под подписью. Без процента (сжатие, облако) — «бегущий» отрезок. */
.pending-file.pending-uploading { max-width: 320px; opacity: 1; }
.pending-uploading .pending-state { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.pending-progress { display: block; width: 100%; min-width: 120px; height: 4px; margin-top: 4px; overflow: hidden; border-radius: 2px; background: var(--soft-2); }
.pending-progress > span { display: block; height: 100%; width: 0; border-radius: 2px; background: var(--accent); transition: width .2s linear; }
.pending-progress-busy > span { width: 35%; animation: pending-progress-run 1.2s ease-in-out infinite; }
@keyframes pending-progress-run { from { transform: translateX(-100%); } to { transform: translateX(290%); } }
@media (prefers-reduced-motion: reduce) {
  .pending-progress > span { transition: none; }
  .pending-progress-busy > span { width: 100%; animation: none; opacity: .5; }
}
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
</style>
