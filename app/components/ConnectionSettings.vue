<script setup lang="ts">
// Вкладка «Подключение» (подписка, API-ключ, совместимый сервис, терминал входа
// в Claude Code), вынесена из app.vue в 0.9.7. Состояние вкладки живёт здесь.
// app.vue вызывает open()/clear() при открытии/закрытии настроек, получает новый
// статус (событие status) и обрабатывает истёкшую сессию (событие expired).
import type { ConnectionMode, ConnectionStatus, ProviderConfig, TerminalEvent } from '~/utils/connection'
const props = defineProps<{ isAdmin: boolean }>()
const emit = defineEmits<{ status: [status: ConnectionStatus]; expired: [caught: unknown] }>()
function expireSession(caught: unknown) {
  if (!(caught instanceof RequestError) || caught.status !== 401) return false
  emit('expired', caught)
  return true
}
let connectionVersion = 0
let terminalController: AbortController | null = null
// Растёт при закрытии окна: незавершённый вход не пишет итог в закрытую вкладку.
let formEpoch = 0
const connection = ref<ConnectionStatus | null>(null)
const connectionMode = ref<ConnectionMode>('subscription')
const connectionBusy = ref<'load' | 'save' | null>(null)
const connectionError = ref('')
const connectionFeedback = ref('')
const apiKey = ref('')
// Совместимый сервис (0.9.4): форма — в components/ProviderSettings.vue.
const providerDraft = ref<ProviderConfig | null>(null)
const providerChanged = computed(() => connectionMode.value === 'claude'
  && JSON.stringify(providerDraft.value) !== JSON.stringify(connection.value?.provider ?? null))
const terminalId = ref('')
const terminalOutput = ref('')
const terminalRunning = ref(false)
const terminalInputBusy = ref(false)
const terminalInput = ref<HTMLInputElement | null>(null)
const terminalScreen = ref<HTMLElement | null>(null)
const confirmAccountSwitch = ref(false)
const terminalText = computed(() => terminalOutput.value
  .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
  .replace(/\r\n/g, '\n')
  .replace(/[^\P{Cc}\t\n]/gu, ''))
const authLink = computed(() => {
  // Claude Code may show a short label for a complete terminal hyperlink.
  const hyperlinks = Array.from(
    terminalOutput.value.matchAll(/\x1b\]8;[^\x07\x1b;]*;(https:\/\/[^\x07\x1b\r\n]+)(?:\x07|\x1b\\)/g),
    match => match[1]!,
  )
  const textLinks = Array.from(terminalText.value.matchAll(/https:\/\/[^\s<>"\\]+(?=\s)/g), match => match[0])
  for (const link of [...hyperlinks, ...textLinks]) {
    try {
      const url = new URL(link)
      if (['claude.ai', 'platform.claude.com', 'console.anthropic.com'].includes(url.host)
        && !url.username && !url.password && url.pathname === '/oauth/authorize'
        && (url.hash || url.search)) return url.href
    } catch { /* Continue looking for the link from Claude Code. */ }
  }
  return ''
})
const canSaveConnection = computed(() => {
  const current = connection.value
  if (!current || current.mode === 'demo' || connectionBusy.value || terminalRunning.value) return false
  const newKey = apiKey.value.trim().length > 0
  if (connectionMode.value === 'claude' && !current.apiKeyConfigured && !newKey) return false
  return connectionMode.value !== current.mode || (connectionMode.value === 'claude' && newKey) || providerChanged.value
})

function clearConnectionForm() {
  stopClaudeTerminal()
  formEpoch++
  connectionVersion++
  connection.value = null
  apiKey.value = ''
  connectionBusy.value = null
  connectionError.value = ''
  connectionFeedback.value = ''
}

function updateConnection(status: ConnectionStatus) {
  connection.value = status
  providerDraft.value = status.provider
  emit('status', status)
}

async function refreshConnection() {
  if (connectionBusy.value || terminalRunning.value || !props.isAdmin) return
  const version = ++connectionVersion
  connectionBusy.value = 'load'
  connectionError.value = ''
  connectionFeedback.value = ''
  const keepSelection = connection.value && connectionMode.value !== connection.value.mode
  try {
    const status = await request<ConnectionStatus>('/api/settings/connection')
    if (version !== connectionVersion) return
    updateConnection(status)
    if (!keepSelection && status.mode !== 'demo') connectionMode.value = status.mode
  } catch (caught) {
    if (version === connectionVersion && !expireSession(caught))
      connectionError.value = 'Не удалось проверить подключение. Попробуйте ещё раз.'
  } finally {
    if (version === connectionVersion) connectionBusy.value = null
  }
}

function stopClaudeTerminal() {
  terminalController?.abort()
  terminalController = null
  terminalRunning.value = false
  terminalInputBusy.value = false
  terminalId.value = ''
  terminalOutput.value = ''
  confirmAccountSwitch.value = false
  if (terminalInput.value) terminalInput.value.value = ''
}

function closeClaudeTerminal() {
  stopClaudeTerminal()
  void refreshConnection()
}

async function readTerminal(response: Response, controller: AbortController) {
  if (!response.body) throw new Error('Empty terminal stream')
  const decoder = new TextDecoder()
  const reader = response.body.getReader()
  let buffer = ''
  let ok: boolean | undefined

  function display(line: string) {
    if (!line || terminalController !== controller) return
    const event = JSON.parse(line) as TerminalEvent
    if (event.type === 'start') terminalId.value = event.id
    if (event.type === 'exit') ok = event.ok
    if (event.type === 'output') {
      terminalOutput.value = (terminalOutput.value + event.text).slice(-24_000)
      void nextTick(() => {
        if (terminalScreen.value) terminalScreen.value.scrollTop = terminalScreen.value.scrollHeight
      })
    }
  }

  try {
    while (ok === undefined) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) display(line)
      if (done) {
        display(buffer)
        break
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  return ok === true
}

async function startClaudeTerminal(action: 'login' | 'switch') {
  if (terminalRunning.value || connectionBusy.value || connectionMode.value !== 'subscription') return
  const epoch = formEpoch
  stopClaudeTerminal()
  connectionError.value = ''
  connectionFeedback.value = ''
  const controller = new AbortController()
  terminalRunning.value = true
  terminalController = controller
  terminalOutput.value = 'Запускаем Claude Code…\n'
  let completed = false
  let failure = ''
  try {
    const response = await fetch('/api/settings/claude-terminal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      body: JSON.stringify({ action }),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) throw await failedRequest(response)
    completed = await readTerminal(response, controller)
  } catch (caught) {
    if (terminalController !== controller || expireSession(caught)) return
    failure = caught instanceof RequestError && caught.status === 409
      ? 'Терминал Claude Code уже открыт. Закройте его и попробуйте снова.'
      : 'Не удалось открыть терминал Claude Code.'
  }
  if (terminalController !== controller) return
  const readyBeforeRefresh = connection.value?.subscriptionReady
  stopClaudeTerminal()
  await refreshConnection()
  if (epoch !== formEpoch) return
  if (completed && connection.value?.subscriptionReady) {
    connectionFeedback.value = 'Вход в Claude Code подтверждён.'
  } else if (!connectionError.value) {
    connectionError.value = failure || (readyBeforeRefresh && connection.value?.subscriptionReady
      ? 'Вход в новый аккаунт не подтверждён.'
      : 'Claude Code не подтвердил вход. Откройте терминал заново.')
  }
}

async function sendTerminalInput() {
  const controller = terminalController
  const field = terminalInput.value
  if (!controller || !terminalId.value || !field || !field.value || terminalInputBusy.value) return
  const data = field.value + '\r'
  field.value = ''
  terminalInputBusy.value = true
  connectionError.value = ''
  try {
    const response = await fetch('/api/settings/claude-terminal/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: terminalId.value, data }),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) throw await failedRequest(response)
  } catch (caught) {
    if (terminalController === controller && !expireSession(caught))
      connectionError.value = 'Ввод не дошёл до терминала. Попробуйте снова.'
  } finally {
    if (terminalController === controller) terminalInputBusy.value = false
  }
}

async function saveConnection() {
  if (!canSaveConnection.value) return
  const version = ++connectionVersion
  const mode = connectionMode.value
  const key = mode === 'claude' ? apiKey.value.trim() : ''
  apiKey.value = ''
  connectionBusy.value = 'save'
  connectionError.value = ''
  connectionFeedback.value = ''
  try {
    const status = await request<ConnectionStatus>('/api/settings/connection', 'PUT', {
      mode,
      ...(key ? { apiKey: key } : {}),
      ...(providerChanged.value ? { provider: providerDraft.value } : {}),
    })
    if (version !== connectionVersion) return
    updateConnection(status)
    connectionFeedback.value = 'Настройки сохранены.'
  } catch (caught) {
    if (version !== connectionVersion || expireSession(caught)) return
    connectionError.value = caught instanceof RequestError && caught.status === 400
      ? errorText(caught, 'Проверьте формат ключа и адрес API и попробуйте ещё раз.')
      : 'Не удалось сохранить настройки. Попробуйте ещё раз.'
  } finally {
    if (version === connectionVersion) connectionBusy.value = null
  }
}

function open() {
  void refreshConnection()
}
const saving = computed(() => connectionBusy.value === 'save')
defineExpose({ open, clear: clearConnectionForm, saving })
onBeforeUnmount(stopClaudeTerminal)
</script>

<template>
<form
  id="settings-panel-connection"
  role="tabpanel"
  aria-labelledby="settings-tab-connection"
  class="connection-form"
  :aria-busy="Boolean(connectionBusy)"
  @submit.prevent="saveConnection"
>
  <p v-if="!connection && connectionBusy === 'load'" class="connection-copy" role="status">Проверяем подключение…</p>
  <p v-if="connection?.mode === 'demo'" class="connection-copy">В деморежиме Claude отвечает без подключения к аккаунту или API.</p>
  <template v-else-if="connection">
    <fieldset class="connection-modes" :disabled="Boolean(connectionBusy) || terminalRunning">
      <legend>Способ подключения</legend>
      <label class="connection-option" :class="{ 'connection-option-active': connectionMode === 'subscription' }">
        <input v-model="connectionMode" name="connection-mode" type="radio" value="subscription" @change="apiKey = ''">
        <span>
          <strong>Личная подписка</strong>
          <small class="connection-option-status">
            {{ connection.subscriptionReady ? 'Вход подтверждён' : 'Нужен вход в Claude Code' }}
          </small>
        </span>
      </label>
      <label class="connection-option" :class="{ 'connection-option-active': connectionMode === 'claude' }">
        <input v-model="connectionMode" name="connection-mode" type="radio" value="claude">
        <span>
          <strong>Claude API</strong>
          <small class="connection-option-status">
            {{ connection.apiKeyConfigured ? 'Ключ сохранён' : 'Нужен API-ключ' }}
          </small>
        </span>
      </label>
    </fieldset>

    <div v-if="connectionMode === 'subscription'" class="connection-help">
      <template v-if="terminalRunning">
        <div class="terminal-heading">
          <strong>Терминал Claude Code</strong>
          <button class="button connection-refresh" type="button" @click="closeClaudeTerminal">Закрыть терминал</button>
        </div>
        <pre ref="terminalScreen" class="terminal-screen" tabindex="0" aria-label="Вывод Claude Code">{{ terminalText }}</pre>
        <a v-if="authLink" class="terminal-auth-link" :href="authLink" target="_blank" rel="noopener noreferrer">Открыть страницу Anthropic ↗</a>
        <p v-if="terminalId" class="connection-copy">Завершите вход на странице Anthropic. Если Claude Code попросит вставить ответ, отправьте его в терминал ниже.</p>
        <div v-if="terminalId" class="terminal-entry">
          <label for="claude-terminal-input">Ввод в терминал</label>
          <div>
            <input
              id="claude-terminal-input"
              ref="terminalInput"
              type="password"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              maxlength="1000"
              :disabled="terminalInputBusy"
              @keydown.enter.prevent.stop="sendTerminalInput"
            >
            <button class="button connection-refresh" type="button" :disabled="terminalInputBusy" @click="sendTerminalInput">Отправить</button>
          </div>
        </div>
      </template>
      <template v-else-if="confirmAccountSwitch">
        <p class="connection-copy">Claude Code выйдет из текущего аккаунта. Затем можно войти в другой аккаунт.</p>
        <div class="terminal-actions">
          <button class="button connection-refresh" type="button" @click="confirmAccountSwitch = false">Отмена</button>
          <button class="button primary" type="button" :disabled="Boolean(connectionBusy)" @click="startClaudeTerminal('switch')">Выйти и продолжить</button>
        </div>
      </template>
      <div v-else class="terminal-actions">
        <button
          v-if="connection.subscriptionReady"
          class="button connection-refresh"
          type="button"
          :disabled="Boolean(connectionBusy)"
          @click="confirmAccountSwitch = true"
        >Войти заново или сменить аккаунт</button>
        <button
          v-else
          class="button connection-refresh"
          type="button"
          :disabled="Boolean(connectionBusy)"
          @click="startClaudeTerminal('login')"
        >Войти в Claude Code</button>
      </div>
    </div>
    <div v-else class="connection-key">
      <label for="anthropic-key">{{ connection.apiKeyConfigured ? 'Новый API-ключ' : providerDraft ? 'Ключ сервиса' : 'API-ключ Anthropic' }}</label>
      <input
        id="anthropic-key"
        v-model="apiKey"
        type="password"
        name="anthropic-key"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        maxlength="512"
        aria-describedby="connection-api-note"
        :disabled="Boolean(connectionBusy)"
        :placeholder="connection.apiKeyConfigured ? 'Введите ключ, чтобы заменить сохранённый' : 'Вставьте ключ из Anthropic Console'"
      >
      <p id="connection-api-note" class="connection-copy">{{ providerDraft ? 'Запросы оплачиваются по тарифам сервиса.' : 'Запросы через API оплачиваются отдельно по тарифам Anthropic Console.' }}</p>
      <ProviderSettings
        v-model="providerDraft"
        :disabled="Boolean(connectionBusy)"
        :key-saved="connection.apiKeyConfigured"
        :saved="connection.provider"
        @expired="emit('expired', new RequestError(401))"
      />
    </div>
  </template>
  <p v-if="connectionError" class="connection-error" role="alert">{{ connectionError }}</p>
  <p v-if="connectionFeedback" class="connection-copy" role="status">{{ connectionFeedback }}</p>
  <div v-if="connection?.mode !== 'demo'" class="connection-actions">
    <button class="button connection-refresh" type="button" :disabled="Boolean(connectionBusy) || terminalRunning" @click="refreshConnection">
      Обновить статус
    </button>
    <button
      v-if="connection && (connectionMode !== connection.mode || apiKey.trim() || providerChanged || connectionBusy === 'save')"
      class="button primary"
      type="submit"
      :disabled="!canSaveConnection"
    >
      {{ connectionBusy === 'save' ? 'Сохраняем…' : 'Сохранить' }}
    </button>
  </div>
</form>
</template>

<style scoped>
.connection-form { display: grid; gap: 14px; }
.connection-modes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; border: 0; }
.connection-modes legend, .connection-key label, .rename-field label { margin-bottom: 7px; color: var(--ink); font-size: .85rem; font-weight: 650; }
.connection-option {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  cursor: pointer;
  font-size: .9rem;
}
.connection-option-active { border-color: var(--focus); background: var(--soft); }
.connection-option input { margin: 4px 0 0; accent-color: var(--focus); }
.connection-option-status { display: block; margin-top: 4px; color: var(--muted); line-height: 1.35; }
.connection-help { padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
.connection-key label, .terminal-entry label, .rename-field label { display: block; }
.connection-key input, .terminal-entry input, .rename-field input {
  width: 100%;
  min-height: 42px;
  margin-bottom: 7px;
  padding: 7px 10px;
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  background: var(--panel);
  color: var(--ink);
}
.connection-copy, .connection-error { margin: 0; color: var(--muted); font-size: .85rem; line-height: 1.5; }
.connection-error { color: var(--danger-ink); }
.connection-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.connection-refresh { border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
.connection-refresh:hover:not(:disabled), .connection-close:hover:not(:disabled) { background: var(--soft); }
.terminal-heading, .terminal-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.terminal-heading { justify-content: space-between; font-size: .9rem; }
.connection-copy + .terminal-actions { margin-top: 10px; }
.terminal-screen {
  max-height: 180px;
  margin: 10px 0;
  padding: 10px;
  overflow: auto;
  border-radius: 6px;
  background: var(--code-bg);
  color: var(--code-ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: .78rem/1.5 ui-monospace, monospace;
}
.terminal-auth-link {
  display: inline-block;
  margin-bottom: 8px;
  color: var(--good-ink);
  font-weight: 650;
  font-size: .87rem;
}
.terminal-entry { margin-top: 8px; font-size: .85rem; }
.terminal-entry > div { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 5px; }
.terminal-entry input { flex: 1 1 170px; min-width: 0; margin: 0; }
.terminal-entry button { align-self: stretch; }
@media (max-width: 425px) {
  .connection-modes { grid-template-columns: minmax(0, 1fr); }
}
.settings-dialog .connection-form,
.settings-dialog .system-info { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 16px 20px 20px; border-top: 0; }
.settings-dialog .connection-form { align-content: start; }
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
.settings-dialog .connection-option { padding: 9px 10px; font-size: .88rem; }
.settings-dialog .connection-help { padding: 10px; }
@media (max-width: 560px) {
  .settings-dialog .connection-form, .settings-dialog .system-info { padding: 14px; }
}
</style>
