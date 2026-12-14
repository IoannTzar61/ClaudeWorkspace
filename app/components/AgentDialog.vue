<script setup lang="ts">
// Окно агента (новый / изменить / копировать), вынесено из app.vue в 0.9.7 (шаг 1.2e).
// Состояние формы — здесь; список агентов хранит app.vue (он нужен боковой панели).
// Наружу: open(agent?, copy) и close() через ref; события saved(agent) и expired.
import type { AccessMode } from '~/utils/access'
import { agentIcons, emptyAgentForm, type Agent, type AgentForm, type ChoiceOption, type EffortChoice, type ModelChoice } from '~/utils/agents'

const props = defineProps<{
  modes: ChoiceOption<AccessMode | ''>[]
  models: ChoiceOption<ModelChoice>[]
  efforts: ChoiceOption<EffortChoice>[]
}>()
const emit = defineEmits<{ saved: [agent: Agent]; expired: [caught: unknown] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const form = ref<AgentForm>(emptyAgentForm())
const editId = ref('')
const busy = ref(false)
const error = ref('')
let epoch = 0

function open(agent?: Agent, copy = false) {
  error.value = ''
  editId.value = agent && !copy ? agent.id : ''
  form.value = agent
    ? { name: copy ? agent.name + ' (копия)' : agent.name, icon: agent.icon, description: agent.description,
        instructions: agent.instructions, mode: agent.mode, model: agent.model, effort: agent.effort }
    : emptyAgentForm()
  // Значения, недоступные учётке, заменяем разрешёнными — иначе сервер откажет при сохранении.
  if (!props.modes.some(option => (option.value || 'chat') === form.value.mode)) form.value.mode = 'chat'
  if (!props.models.some(option => option.value === form.value.model)) form.value.model = props.models[0]?.value ?? ''
  if (!props.efforts.some(option => option.value === form.value.effort)) form.value.effort = props.efforts.at(-1)?.value ?? 'low'
  dialog.value?.showModal()
}

function close() {
  epoch++
  dialog.value?.close()
}

async function save() {
  if (busy.value) return
  const version = epoch
  busy.value = true
  error.value = ''
  try {
    const { agent } = editId.value
      ? await request<{ agent: Agent }>('/api/agents/' + encodeURIComponent(editId.value), 'PATCH', form.value)
      : await request<{ agent: Agent }>('/api/agents', 'POST', form.value)
    if (version !== epoch) return
    emit('saved', agent)
    dialog.value?.close()
  } catch (caught) {
    if (version !== epoch) return
    emit('expired', caught)
    if (version !== epoch) return
    error.value = errorText(caught, 'Не удалось сохранить агента.')
  } finally {
    if (version === epoch) busy.value = false
  }
}

defineExpose({ open, close })
</script>

<template>
<dialog
  ref="dialog"
  class="connection-dialog agent-dialog"
  aria-labelledby="agent-title"
  @cancel="busy && $event.preventDefault()"
  @keydown.esc.stop
>
  <header class="connection-header">
    <h2 id="agent-title">{{ editId ? 'Агент: ' + form.name : 'Новый агент' }}</h2>
    <button type="button" class="connection-close" aria-label="Закрыть" :disabled="busy" @click="dialog?.close()">×</button>
  </header>
  <form class="connection-form agent-form" :aria-busy="busy" @submit.prevent="save">
    <div class="agent-form-row">
      <label class="agent-field agent-field-icon">
        Значок
        <select v-model="form.icon" class="chip-select">
          <option v-for="icon in agentIcons" :key="icon" :value="icon">{{ icon }}</option>
        </select>
      </label>
      <label class="agent-field agent-field-grow">
        Имя
        <input v-model="form.name" type="text" maxlength="60" required placeholder="Например: Переводчик" autocomplete="off">
      </label>
    </div>
    <label class="agent-field">
      Описание <small>необязательно, видно при наведении</small>
      <input v-model="form.description" type="text" maxlength="200" autocomplete="off">
    </label>
    <label class="agent-field">
      Инструкция <small>кто он, что делает, как отвечает · {{ form.instructions.length }} / 8000</small>
      <textarea v-model="form.instructions" rows="8" maxlength="8000" required placeholder="Ты помощник по … Отвечай кратко, по пунктам. Всегда …" />
    </label>
    <div class="agent-form-row">
      <label class="agent-field">
        Режим
        <select v-model="form.mode" class="chip-select">
          <option v-for="option in modes" :key="option.value || 'chat'" :value="option.value || 'chat'">{{ option.label }}</option>
        </select>
      </label>
      <label class="agent-field">
        Модель
        <select v-model="form.model" class="chip-select">
          <option v-for="option in models" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </label>
      <label class="agent-field">
        Глубина
        <select v-model="form.effort" class="chip-select">
          <option v-for="option in efforts" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </label>
    </div>
    <p v-if="form.mode === 'auto-full'" class="connection-error">AUTO (полный): агент будет выполнять команды от root без подтверждений.</p>
    <p v-else-if="form.mode === 'server' || form.mode === 'auto'" class="connection-copy">Режим с доступом к серверу: команды от root, доступ монопольный.</p>
    <p class="connection-copy">Агент запускается отдельным чатом. Инструкция дополняет правила панели, но не отменяет режимы доступа и подтверждения.</p>
    <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
    <div class="connection-actions">
      <button class="button connection-refresh" type="button" :disabled="busy" @click="dialog?.close()">Отмена</button>
      <button class="button primary" type="submit" :disabled="busy || !form.name.trim() || !form.instructions.trim()">
        {{ busy ? 'Сохраняем…' : 'Сохранить' }}
      </button>
    </div>
  </form>
</dialog>
</template>

<style scoped>
.connection-dialog {
  width: min(520px, calc(100vw - 24px));
  max-height: calc(100dvh - 24px);
  overflow: auto;
  padding: clamp(16px, 5vw, 25px);
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 18px 65px #17202026;
}
.connection-dialog::backdrop { background: #17202085; }
.connection-header { display: flex; justify-content: space-between; align-items: center; gap: 15px; margin-bottom: 16px; }
.connection-header h2 { margin: 0; font-size: clamp(1.35rem, 5vw, 1.65rem); font-weight: 650; letter-spacing: -.035em; }
.connection-close {
  display: grid;
  width: 34px;
  height: 34px;
  padding: 0;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: 1.3rem;
}
.connection-form { display: grid; gap: 14px; }
.connection-copy, .connection-error { margin: 0; color: var(--muted); font-size: .85rem; line-height: 1.5; }
.connection-error { color: var(--danger-ink); }
.connection-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.connection-refresh { border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
.connection-refresh:hover:not(:disabled), .connection-close:hover:not(:disabled) { background: var(--soft); }
.settings-dialog .connection-header { flex: none; margin: 0; padding: 16px 20px 10px; }
.settings-dialog .connection-header h2 { font-size: 1.3rem; }
.settings-dialog .connection-form,
.settings-dialog .system-info { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 16px 20px 20px; border-top: 0; }
.settings-dialog .connection-form { align-content: start; }
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
.settings-dialog .connection-close { width: 32px; height: 32px; font-size: 1.15rem; }
@media (max-width: 560px) {
  .settings-dialog .connection-header { padding: 12px 14px 8px; }
  .settings-dialog .connection-form, .settings-dialog .system-info { padding: 14px; }
}
/* ---------- Окно браузера сервера ---------- */
/* Составной селектор нужен, чтобы перебить ширину .connection-dialog (520px). */
.connection-dialog.browser-dialog {
  width: min(1440px, calc(100vw - 32px)); height: min(920px, calc(100dvh - 32px));
  min-width: min(520px, 100vw); min-height: 360px; max-width: 100vw; max-height: 100dvh;
  padding: 0; overflow: hidden; resize: both;
}
.connection-dialog.browser-dialog-max {
  width: 100vw; height: 100dvh; margin: 0; border: 0; border-radius: 0; resize: none;
}
@media (max-width: 730px) {
  .connection-dialog.browser-dialog { width: 100vw; height: 100dvh; margin: 0; border: 0; border-radius: 0; resize: none; }
}
</style>
