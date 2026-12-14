<script setup lang="ts">
// Окно облака: «Файл из облака», «Сохранить в облако», «Резервная копия базы».
// Вынесено из app.vue в 0.9.7 (шаг 1.2e). Код дословный, кроме имён (cloudPath → path и т. п.).
// Наружу через ref: open(purpose, remotes), setLocation(remote, path), close().
// Список дисков (cloud) и проверка «есть ли диски» остались в app.vue (их же показывает CloudSettings.vue).
// Приложить файл к сообщению — prop attach из app.vue: он работает со списком вложений и сам закрывает окно;
// если файл приложить нельзя, возвращает текст ошибки.
import type { CloudAbout, CloudEntry, CloudRemote } from '~/utils/cloud'
import type { CloudPurpose } from '~/utils/composer'

const props = defineProps<{ attach: (entry: CloudEntry, remote: string) => Promise<string | undefined> }>()
const emit = defineEmits<{ expired: [caught: unknown] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const remotes = ref<CloudRemote[]>([])
const purpose = ref<CloudPurpose>({ kind: 'attach' })
const remote = ref('')
const path = ref('')
const entries = ref<CloudEntry[]>([])
const aboutInfo = ref<CloudAbout>(null)
const busy = ref(false)
const error = ref('')
const done = ref('')
const crumbs = computed(() => {
  const parts = path.value ? path.value.split('/') : []
  return parts.map((name, index) => ({ name, path: parts.slice(0, index + 1).join('/') }))
})

function expire(caught: unknown) {
  if (!(caught instanceof RequestError) || caught.status !== 401) return false
  emit('expired', caught)
  return true
}

async function open(next: CloudPurpose, list: CloudRemote[]) {
  purpose.value = next
  error.value = ''
  done.value = ''
  remotes.value = list
  if (!list.some(item => item.name === remote.value)) remote.value = list[0]!.name
  path.value = next.kind === 'backup' && !path.value ? '' : path.value
  dialog.value?.showModal()
  await browse(path.value, true)
}

// Кнопки «Открыть» и «Резервная копия базы» во вкладке настроек: сначала задать диск и папку, потом open().
function setLocation(nextRemote: string, nextPath: string) {
  remote.value = nextRemote
  path.value = nextPath
}

function close() {
  dialog.value?.close()
}

async function browse(target: string, about = false) {
  busy.value = true
  error.value = ''
  try {
    const result = await request<{ path: string; entries: CloudEntry[]; about: CloudAbout }>('/api/cloud/list?remote='
      + encodeURIComponent(remote.value) + '&path=' + encodeURIComponent(target) + (about ? '&about=1' : ''))
    path.value = result.path
    entries.value = result.entries
    if (about) aboutInfo.value = result.about
  } catch (caught) {
    if (!expire(caught)) error.value = errorText(caught, 'Не удалось открыть папку.')
    if (target) path.value = target.split('/').slice(0, -1).join('/')
  } finally {
    busy.value = false
  }
}

async function pick(entry: CloudEntry) {
  if (entry.dir) return browse(entry.path)
  if (purpose.value.kind !== 'attach') return
  const problem = await props.attach(entry, remote.value)
  if (problem) error.value = problem
}

/** Сохранить в облако (файл чата) или сделать резервную копию — в текущую папку. */
async function saveHere() {
  const current = purpose.value
  busy.value = true
  error.value = ''
  done.value = ''
  try {
    if (current.kind === 'save') {
      const { path: saved } = await request<{ path: string }>('/api/cloud/save', 'POST', { attachmentId: current.attachmentId, remote: remote.value, folder: path.value })
      done.value = `Сохранено: ${remote.value}:/${saved}`
    } else if (current.kind === 'backup') {
      const { path: saved, size } = await request<{ path: string; size: number }>('/api/cloud/backup', 'POST', { remote: remote.value, folder: path.value || 'claude-workspace-backup' })
      done.value = `Копия базы (${formatBytes(size)}) сохранена: ${remote.value}:/${saved}`
    }
    await browse(path.value)
  } catch (caught) {
    if (!expire(caught)) error.value = errorText(caught, 'Не удалось сохранить в облако.')
  } finally {
    busy.value = false
  }
}

const bytes = (value: number | null | undefined) => value == null ? '—' : formatBytes(value)

defineExpose({ open, setLocation, close })
</script>

<template>
  <dialog
    ref="dialog"
    class="connection-dialog cloud-dialog"
    aria-labelledby="cloud-dialog-title"
    @keydown.esc.stop
  >
    <header class="connection-header">
      <h2 id="cloud-dialog-title">
        {{ purpose.kind === 'attach' ? 'Файл из облака' : purpose.kind === 'save' ? 'Сохранить «' + purpose.name + '» в облако' : 'Резервная копия базы' }}
      </h2>
      <button type="button" class="connection-close" aria-label="Закрыть" @click="dialog?.close()">×</button>
    </header>
    <div class="connection-form">
      <div class="cloud-toolbar">
        <select v-model="remote" class="chip-select" aria-label="Диск" :disabled="busy" @change="browse('', true)">
          <option v-for="item in remotes" :key="item.name" :value="item.name">☁ {{ item.name }}</option>
        </select>
        <nav class="cloud-crumbs" aria-label="Путь">
          <button type="button" :disabled="busy" @click="browse('')">/</button>
          <template v-for="crumb in crumbs" :key="crumb.path">
            <span aria-hidden="true">›</span>
            <button type="button" :disabled="busy" @click="browse(crumb.path)">{{ crumb.name }}</button>
          </template>
        </nav>
        <small v-if="aboutInfo?.free != null" class="cloud-free">свободно {{ bytes(aboutInfo.free) }} из {{ bytes(aboutInfo.total) }}</small>
      </div>
      <ul class="cloud-entries" :aria-busy="busy">
        <li v-if="busy && !entries.length" class="connection-copy">Загружаем…</li>
        <li v-else-if="!entries.length" class="connection-copy">Папка пуста.</li>
        <li v-for="entry in entries" :key="entry.path">
          <button
            type="button"
            class="cloud-entry"
            :disabled="busy || (!entry.dir && purpose.kind !== 'attach')"
            :title="entry.dir ? 'Открыть папку' : purpose.kind === 'attach' ? 'Приложить к сообщению' : ''"
            @click="pick(entry)"
          >
            <span aria-hidden="true">{{ entry.dir ? '📁' : '📄' }}</span>
            <span class="cloud-entry-name">{{ entry.name }}</span>
            <small>{{ entry.dir ? '' : bytes(entry.size) }}</small>
          </button>
        </li>
      </ul>
      <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
      <p v-if="done" class="connection-success" role="status">{{ done }}</p>
      <div class="connection-actions">
        <button class="button connection-refresh" type="button" @click="dialog?.close()">Закрыть</button>
        <button v-if="purpose.kind !== 'attach'" class="button primary" type="button" :disabled="busy" @click="saveHere">
          {{ busy ? 'Сохраняем…' : purpose.kind === 'save' ? 'Сохранить в эту папку' : 'Сделать копию в эту папку' }}
        </button>
      </div>
    </div>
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
</style>
