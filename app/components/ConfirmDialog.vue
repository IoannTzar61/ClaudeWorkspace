<script setup lang="ts">
// Окно подтверждения, вынесено из app.vue в 0.9.7 (шаг 1.2e).
// Наружу: open(state) и close() через ref; при ошибке — событие expired (родитель решает, истекла ли сессия).
// close() вызывает и app.vue при выходе (clearWorkspace): тогда результат идущего действия игнорируется —
// раньше это делала проверка workspaceVersion, теперь собственный счётчик epoch.
import type { ConfirmState } from '~/utils/confirm'

const emit = defineEmits<{ expired: [caught: unknown] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const state = ref<ConfirmState | null>(null)
const busy = ref(false)
const error = ref('')
let epoch = 0

function open(next: ConfirmState) {
  const element = dialog.value
  if (!element || element.open) return
  state.value = next
  error.value = ''
  busy.value = false
  element.showModal()
}

function close() {
  epoch++
  dialog.value?.close()
}

function onCancel(event: Event) {
  if (busy.value) event.preventDefault()
}

async function run() {
  const current = state.value
  if (!current || busy.value) return
  const version = epoch
  busy.value = true
  error.value = ''
  try {
    await current.run()
    if (version === epoch) dialog.value?.close()
  } catch (caught) {
    if (version !== epoch) return
    // При 401 родитель синхронно вызывает clearWorkspace → close() → epoch меняется.
    emit('expired', caught)
    if (version !== epoch) return
    error.value = caught instanceof RequestError && caught.status === 409 && !caught.detail
      ? 'В этом чате идёт ответ. Остановите его и повторите.'
      : errorText(caught, 'Не удалось выполнить действие. Попробуйте ещё раз.')
  } finally {
    if (version === epoch) busy.value = false
  }
}

defineExpose({ open, close })
</script>

<template>
  <dialog
    ref="dialog"
    class="connection-dialog rename-dialog"
    aria-labelledby="confirm-title"
    @close="state = null"
    @cancel="onCancel"
    @keydown.esc.stop
  >
    <header class="connection-header">
      <h2 id="confirm-title">{{ state?.title }}</h2>
    </header>
    <div class="connection-form">
      <p class="connection-copy">{{ state?.text }}</p>
      <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
      <div class="connection-actions">
        <button class="button connection-refresh" type="button" :disabled="busy" @click="dialog?.close()">Отмена</button>
        <button class="button danger-button" type="button" :disabled="busy" @click="run">{{ busy ? 'Выполняем…' : state?.confirmLabel }}</button>
      </div>
    </div>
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
