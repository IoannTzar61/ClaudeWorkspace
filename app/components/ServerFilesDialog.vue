<script setup lang="ts">
// v0.9.7: окно «Файл с сервера» (кнопка 🗂 у поля ввода) — приложить то, что уже лежит на сервере,
// без повторной загрузки: прошлые вложения из всех чатов учётки или файл из её папки /srv/workspace/<логин>.
// Наружу через ref: open(). Само вложение делает prop attach (useUploads.attachServerFile): вернул текст —
// показываем ошибкой и окно не закрываем.
import type { ServerFileSource } from '~/utils/composer'

type RecentFile = { id: string; name: string; size: number; direction: 'in' | 'out'; createdAt: string; chatId: string; chatTitle: string }
type AreaEntry = { name: string; path: string; dir: boolean; size: number; modified: string }
type AreaListing = { root: string; path: string; entries: AreaEntry[]; truncated: boolean }

const props = defineProps<{ attach: (source: ServerFileSource, name: string, size: number) => Promise<string | undefined> }>()
const emit = defineEmits<{ expired: [caught: unknown] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const tab = ref<'recent' | 'folder'>('recent')
const recent = ref<RecentFile[]>([])
const query = ref('')
const area = ref<AreaListing | null>(null)
const busy = ref(false)
const error = ref('')

const shownRecent = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return recent.value
  return recent.value.filter(file => words.every(word => (file.name + ' ' + file.chatTitle).toLowerCase().includes(word)))
})
const crumbs = computed(() => {
  const parts = area.value?.path ? area.value.path.split('/') : []
  return parts.map((name, index) => ({ name, path: parts.slice(0, index + 1).join('/') }))
})

function expire(caught: unknown) {
  if (!(caught instanceof RequestError) || caught.status !== 401) return false
  emit('expired', caught)
  return true
}

async function open() {
  error.value = ''
  query.value = ''
  dialog.value?.showModal()
  await (tab.value === 'recent' ? loadRecent() : browse(area.value?.path ?? ''))
}

function close() {
  dialog.value?.close()
}

async function loadRecent() {
  busy.value = true
  error.value = ''
  try {
    recent.value = (await request<{ files: RecentFile[] }>('/api/files/recent')).files
  } catch (caught) {
    if (!expire(caught)) error.value = errorText(caught, 'Не удалось получить список файлов.')
  } finally {
    busy.value = false
  }
}

async function browse(path: string) {
  busy.value = true
  error.value = ''
  try {
    area.value = await request<AreaListing>('/api/files/folder?path=' + encodeURIComponent(path))
  } catch (caught) {
    if (expire(caught)) return
    error.value = errorText(caught, 'Не удалось открыть папку.')
    // Папку удалили — возвращаемся в корень.
    if (path) await browse('')
  } finally {
    busy.value = false
  }
}

function switchTab(next: 'recent' | 'folder') {
  if (tab.value === next) return
  tab.value = next
  void (next === 'recent' ? loadRecent() : browse(area.value?.path ?? ''))
}

async function pick(source: ServerFileSource, name: string, size: number) {
  busy.value = true
  error.value = ''
  try {
    // attach сразу добавляет файл в поле ввода («берём с сервера…») и ждёт сервер — окно закрываем сразу.
    const pending = props.attach(source, name, size)
    close()
    const problem = await pending
    if (problem) {
      error.value = problem
      dialog.value?.showModal()
    }
  } finally {
    busy.value = false
  }
}

function pickEntry(entry: AreaEntry) {
  if (entry.dir) return browse(entry.path)
  return pick({ path: entry.path }, entry.name, entry.size)
}

const day = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })

defineExpose({ open, close })
</script>

<template>
  <dialog
    ref="dialog"
    class="connection-dialog cloud-dialog"
    aria-labelledby="server-files-title"
    @keydown.esc.stop
  >
    <header class="connection-header">
      <h2 id="server-files-title">Файл с сервера</h2>
      <button type="button" class="connection-close" aria-label="Закрыть" @click="close">×</button>
    </header>
    <div class="connection-form">
      <div class="server-files-tabs" role="tablist" aria-label="Откуда взять файл">
        <button type="button" role="tab" :aria-selected="tab === 'recent'" :class="{ active: tab === 'recent' }" @click="switchTab('recent')">
          Прошлые вложения
        </button>
        <button type="button" role="tab" :aria-selected="tab === 'folder'" :class="{ active: tab === 'folder' }" @click="switchTab('folder')">
          Моя папка
        </button>
      </div>

      <template v-if="tab === 'recent'">
        <input
          v-model="query"
          class="server-files-search"
          type="search"
          placeholder="Поиск по имени файла или чата"
          aria-label="Поиск по имени файла или чата"
        >
        <ul class="cloud-entries" :aria-busy="busy">
          <li v-if="busy && !recent.length" class="connection-copy">Загружаем…</li>
          <li v-else-if="!recent.length" class="connection-copy">
            Здесь появятся файлы, которые вы прикладывали к сообщениям и которые отдавал Claude. Они хранятся 30 дней.
          </li>
          <li v-else-if="!shownRecent.length" class="connection-copy">Ничего не нашлось.</li>
          <li v-for="file in shownRecent" :key="file.id">
            <button
              type="button"
              class="cloud-entry"
              :disabled="busy"
              :title="'Приложить к сообщению. Из чата «' + file.chatTitle + '»'"
              @click="pick({ attachmentId: file.id }, file.name, file.size)"
            >
              <span aria-hidden="true">{{ file.direction === 'out' ? '📥' : '📄' }}</span>
              <span class="cloud-entry-name">
                {{ file.name }}
                <small class="server-files-chat">{{ file.direction === 'out' ? 'от Claude · ' : '' }}{{ file.chatTitle }}</small>
              </span>
              <small>{{ formatBytes(file.size) }} · {{ day(file.createdAt) }}</small>
            </button>
          </li>
        </ul>
      </template>

      <template v-else>
        <div class="cloud-toolbar">
          <nav class="cloud-crumbs" aria-label="Путь">
            <button type="button" :disabled="busy" :title="area?.root" @click="browse('')">{{ area?.root ?? 'Моя папка' }}</button>
            <template v-for="crumb in crumbs" :key="crumb.path">
              <span aria-hidden="true">›</span>
              <button type="button" :disabled="busy" @click="browse(crumb.path)">{{ crumb.name }}</button>
            </template>
          </nav>
        </div>
        <ul class="cloud-entries" :aria-busy="busy">
          <li v-if="busy && !area" class="connection-copy">Загружаем…</li>
          <li v-else-if="!area?.entries.length" class="connection-copy">
            {{ area?.path ? 'Папка пуста.' : 'В вашей папке пока ничего нет. Сюда попадают ваши загрузки и файлы, которые сделал Claude.' }}
          </li>
          <li v-for="entry in area?.entries ?? []" :key="entry.path">
            <button
              type="button"
              class="cloud-entry"
              :disabled="busy"
              :title="entry.dir ? 'Открыть папку' : 'Приложить к сообщению'"
              @click="pickEntry(entry)"
            >
              <span aria-hidden="true">{{ entry.dir ? '📁' : '📄' }}</span>
              <span class="cloud-entry-name">{{ entry.name }}</span>
              <small>{{ entry.dir ? '' : formatBytes(entry.size) + ' · ' + day(entry.modified) }}</small>
            </button>
          </li>
          <li v-if="area?.truncated" class="connection-copy">Показаны первые 500. Остальное — в подпапках или через Claude.</li>
        </ul>
      </template>

      <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
      <div class="connection-actions">
        <button class="button connection-refresh" type="button" @click="close">Закрыть</button>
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
.server-files-tabs { display: flex; gap: 4px; padding: 3px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface); }
.server-files-tabs button { flex: 1; padding: 6px 10px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); font: inherit; font-size: .88rem; }
.server-files-tabs button.active { background: var(--panel); color: var(--ink); box-shadow: 0 1px 3px #17202022; }
.server-files-search { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; font-size: .9rem; }
.server-files-chat { display: block; overflow: hidden; color: var(--muted); font-size: .75rem; text-overflow: ellipsis; }
</style>
