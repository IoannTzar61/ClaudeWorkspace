<script setup lang="ts">
// Окно ввода названия, вынесено из app.vue в 0.9.7 (шаг 1.2e). Одно и то же окно служит
// для «Переименовать чат» и для групп (в app.vue два экземпляра: renameDialog и nameDialog).
// Наружу: open(prompt), close() и busy через ref; при ошибке — событие expired, как у ConfirmDialog.
// close() вызывает app.vue при выходе: результат идущего сохранения тогда игнорируется (счётчик epoch).
import type { NamePrompt } from '~/utils/name-dialog'

const props = defineProps<{ prefix: string }>()
const emit = defineEmits<{ expired: [caught: unknown] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const prompt = ref<NamePrompt | null>(null)
const draft = ref('')
const busy = ref(false)
const error = ref('')
let epoch = 0

async function open(next: NamePrompt) {
  const element = dialog.value
  if (!element || element.open || busy.value) return
  prompt.value = next
  draft.value = next.initial
  error.value = ''
  busy.value = false
  element.showModal()
  await nextTick()
  if (element.open) input.value?.select()
}

function close() {
  epoch++
  dialog.value?.close()
}

function clear() {
  prompt.value = null
  draft.value = ''
  error.value = ''
  busy.value = false
}

function onCancel(event: Event) {
  if (busy.value) event.preventDefault()
}

async function save() {
  const current = prompt.value
  if (!current || busy.value) return
  const name = draft.value.trim()
  if (!name || [...name].length > current.limit || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) {
    error.value = `Введите название в одну строку длиной до ${current.limit} символов.`
    input.value?.focus()
    return
  }
  const version = epoch
  busy.value = true
  error.value = ''
  try {
    await current.save(name)
    if (version === epoch) dialog.value?.close()
  } catch (caught) {
    if (version !== epoch) return
    // При 401 родитель синхронно вызывает clearWorkspace → close() → epoch меняется.
    emit('expired', caught)
    if (version !== epoch) return
    error.value = caught instanceof RequestError && caught.status === 400 ? current.badRequestText : current.failText
  } finally {
    if (version === epoch) busy.value = false
  }
}

defineExpose({ open, close, busy })
</script>

<template>
  <dialog
    ref="dialog"
    class="connection-dialog rename-dialog"
    :aria-labelledby="props.prefix + '-title'"
    @close="clear"
    @cancel="onCancel"
    @keydown.esc.stop
  >
    <header class="connection-header">
      <h2 :id="props.prefix + '-title'">{{ prompt?.title }}</h2>
    </header>
    <form class="connection-form" :aria-busy="busy" @submit.prevent="save">
      <div class="rename-field">
        <label :for="props.prefix + '-input'">{{ prompt?.label }}</label>
        <input
          :id="props.prefix + '-input'"
          ref="input"
          v-model="draft"
          type="text"
          :maxlength="prompt?.maxlength"
          autocomplete="off"
          :aria-describedby="props.prefix + '-help'"
          :disabled="busy"
          @input="error = ''"
        >
        <p :id="props.prefix + '-help'" class="connection-copy">{{ prompt?.hint }}</p>
      </div>
      <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
      <div class="connection-actions">
        <button class="button connection-refresh" type="button" :disabled="busy" @click="dialog?.close()">Отмена</button>
        <button class="button primary" type="submit" :disabled="busy">{{ busy ? 'Сохраняем…' : prompt?.submitLabel }}</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.rename-dialog { width: min(440px, calc(100vw - 24px)); }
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
.connection-form { display: grid; gap: 14px; }
.connection-modes legend, .connection-key label, .rename-field label { margin-bottom: 7px; color: var(--ink); font-size: .85rem; font-weight: 650; }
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
.settings-dialog .connection-header { flex: none; margin: 0; padding: 16px 20px 10px; }
.settings-dialog .connection-header h2 { font-size: 1.3rem; }
.settings-dialog .connection-form,
.settings-dialog .system-info { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 16px 20px 20px; border-top: 0; }
.settings-dialog .connection-form { align-content: start; }
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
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
