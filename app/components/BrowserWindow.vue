<script setup lang="ts">
// Окно «Браузер сервера» (0.9.3–0.9.4), вынесено из app.vue в 0.9.7.
// Наружу: open() и close() через ref; при истёкшей сессии — событие expired с ошибкой.
const emit = defineEmits<{ expired: [caught: unknown] }>()
// Истёкшая сессия: родитель сбрасывает рабочую область. Возвращает true, если ошибка — 401.
function expireSession(caught: unknown) {
  if (!(caught instanceof RequestError) || caught.status !== 401) return false
  emit('expired', caught)
  return true
}

type BrowserInfo = { state: 'unavailable' | 'not-installed' | 'stopped' | 'running' | 'error'; message: string; startedAt: string | null; path: string }
const browserDialog = ref<HTMLDialogElement | null>(null)
const browserUrl = ref('')
const browserBusy = ref(false)
const browserError = ref('')
const browserInfo = ref<BrowserInfo | null>(null)
// Мини-диагностика (0.9.4): показывается при ошибке запуска или по кнопке «Диагностика».
type BrowserCheck = { id: string; ok: boolean; text: string }
const browserChecks = ref<BrowserCheck[]>([])
const browserDiagBusy = ref(false)
// Предупреждение от запущенного браузера (например, сетевые ограничения не применились).
const browserWarning = computed(() => browserInfo.value?.state === 'running' ? browserInfo.value.message : '')
// Размер окна: «window» — большое окно с ручкой изменения размера, «max» — на всё окно вкладки.
// Отдельно — настоящий полноэкранный режим (Fullscreen API) для обёртки окна.
type BrowserSize = 'window' | 'max'
const browserShell = ref<HTMLElement | null>(null)
const browserSize = ref<BrowserSize>('window')
const browserFullscreen = ref(false)

function setBrowserSize(size: BrowserSize) {
  browserSize.value = size
  try { localStorage.setItem('cw-browser-size', size) } catch { /* приватный режим: просто не запоминаем */ }
}

function toggleBrowserSize() {
  setBrowserSize(browserSize.value === 'max' ? 'window' : 'max')
}

async function toggleBrowserFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await browserShell.value?.requestFullscreen()
  } catch {
    browserError.value = 'Браузер не разрешил полноэкранный режим. Используйте «Развернуть».'
  }
}

function onBrowserFullscreenChange() {
  browserFullscreen.value = Boolean(document.fullscreenElement && document.fullscreenElement === browserShell.value)
}

function openBrowserTab() {
  if (browserUrl.value) window.open(browserUrl.value, '_blank', 'noopener')
}

onMounted(() => {
  try {
    if (localStorage.getItem('cw-browser-size') === 'max') browserSize.value = 'max'
  } catch { /* нет доступа к localStorage */ }
  document.addEventListener('fullscreenchange', onBrowserFullscreenChange)
})
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onBrowserFullscreenChange))

async function loadBrowserDiag() {
  browserDiagBusy.value = true
  try {
    browserChecks.value = (await request<{ checks: BrowserCheck[] }>('/api/browser/diag')).checks
  } catch (caught) {
    if (!expireSession(caught)) browserChecks.value = [{ id: 'diag', ok: false, text: errorText(caught, 'Диагностика недоступна.') }]
  } finally {
    browserDiagBusy.value = false
  }
}

function toggleBrowserDiag() {
  if (browserChecks.value.length) browserChecks.value = []
  else void loadBrowserDiag()
}

async function openBrowserWindow() {
  browserError.value = ''
  browserUrl.value = ''
  browserChecks.value = []
  if (!browserDialog.value?.open) browserDialog.value?.showModal()
  browserBusy.value = true
  try {
    const result = await request<{ status: BrowserInfo; url: string | null }>('/api/browser/session', 'POST', {})
    browserInfo.value = result.status
    browserUrl.value = result.url || ''
  } catch (caught) {
    if (!expireSession(caught)) {
      browserError.value = errorText(caught, 'Не удалось открыть браузер сервера.')
      void loadBrowserDiag()
    }
  } finally {
    browserBusy.value = false
  }
}

async function resetBrowserProfileWindow() {
  if (!window.confirm('Очистить профиль браузера? Все входы на сайты (Google, Яндекс, claude.ai и другие) сбросятся, вкладки закроются. Прошлый профиль сохранится на сервере до следующей очистки.')) return
  browserBusy.value = true
  browserError.value = ''
  try {
    browserInfo.value = await request<BrowserInfo>('/api/browser/reset-profile', 'POST', {})
    browserUrl.value = ''
    browserError.value = ''
    browserChecks.value = []
  } catch (caught) {
    if (!expireSession(caught)) browserError.value = errorText(caught, 'Не удалось очистить профиль.')
  } finally {
    browserBusy.value = false
  }
}

// Стартовые страницы (0.9.4): хранит сервер, применяются при следующем запуске браузера.
const browserPagesOpen = ref(false)
const browserPagesText = ref('')
const browserPagesNote = ref('')
const browserPagesBusy = ref(false)

async function toggleBrowserPages() {
  if (browserPagesOpen.value) { browserPagesOpen.value = false; return }
  browserPagesNote.value = ''
  browserPagesBusy.value = true
  try {
    const result = await request<{ urls: string[] }>('/api/browser/start-pages')
    browserPagesText.value = result.urls.join('\n')
    browserPagesOpen.value = true
  } catch (caught) {
    if (!expireSession(caught)) browserError.value = errorText(caught, 'Не удалось прочитать стартовые страницы.')
  } finally {
    browserPagesBusy.value = false
  }
}

async function saveBrowserPages() {
  browserPagesBusy.value = true
  browserPagesNote.value = ''
  try {
    const urls = browserPagesText.value.split(/\s+/).map(url => url.trim()).filter(Boolean)
    const result = await request<{ urls: string[] }>('/api/browser/start-pages', 'POST', { urls })
    browserPagesText.value = result.urls.join('\n')
    browserPagesNote.value = result.urls.length
      ? 'Сохранено. Страницы откроются при следующем запуске браузера (после «Остановить»).'
      : 'Сохранено: при запуске будет открываться новая вкладка.'
  } catch (caught) {
    if (!expireSession(caught)) browserPagesNote.value = errorText(caught, 'Не удалось сохранить.')
  } finally {
    browserPagesBusy.value = false
  }
}

function closeBrowserWindow() {
  // Окно только скрывается: браузер продолжает работать для агента. Остановка — отдельной кнопкой.
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  browserUrl.value = ''
  browserDialog.value?.close()
}

async function stopBrowserWindow() {
  browserBusy.value = true
  browserError.value = ''
  try {
    browserInfo.value = await request<BrowserInfo>('/api/browser/stop', 'POST', {})
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    browserUrl.value = ''
    browserDialog.value?.close()
  } catch (caught) {
    if (!expireSession(caught)) browserError.value = errorText(caught, 'Не удалось остановить браузер.')
  } finally {
    browserBusy.value = false
  }
}

defineExpose({ open: openBrowserWindow, close: () => browserDialog.value?.close() })
</script>

<template>
<dialog
  ref="browserDialog"
  class="connection-dialog browser-dialog"
  :class="{ 'browser-dialog-max': browserSize === 'max' }"
  aria-labelledby="browser-dialog-title"
  @cancel.prevent="closeBrowserWindow"
>
  <div ref="browserShell" class="browser-shell">
    <header class="browser-bar">
      <h2 id="browser-dialog-title" class="browser-title"><span aria-hidden="true">🌐</span> Браузер сервера</h2>
      <span class="browser-note" title="Трафик идёт с IP сервера. «Скрыть» не останавливает браузер: агент продолжает работать.">IP сервера · «Скрыть» не останавливает</span>
      <div class="browser-tools">
        <button
          class="browser-tool"
          type="button"
          :aria-pressed="browserSize === 'max'"
          :title="browserSize === 'max' ? 'Вернуть обычный размер окна' : 'Развернуть на всю вкладку'"
          @click="toggleBrowserSize"
        ><span aria-hidden="true">{{ browserSize === 'max' ? '⤡' : '⤢' }}</span><span class="browser-tool-label">{{ browserSize === 'max' ? 'Свернуть' : 'Развернуть' }}</span></button>
        <button
          class="browser-tool"
          type="button"
          :aria-pressed="browserFullscreen"
          :title="browserFullscreen ? 'Выйти из полноэкранного режима (Esc)' : 'Во весь экран монитора'"
          @click="toggleBrowserFullscreen"
        ><span aria-hidden="true">⛶</span><span class="browser-tool-label">{{ browserFullscreen ? 'Выйти из полного экрана' : 'Весь экран' }}</span></button>
        <button
          class="browser-tool"
          type="button"
          :disabled="!browserUrl"
          title="Открыть в отдельной вкладке"
          @click="openBrowserTab"
        ><span aria-hidden="true">↗</span><span class="browser-tool-label">Вкладка</span></button>
        <button
          class="browser-tool"
          type="button"
          :disabled="browserDiagBusy"
          :aria-pressed="browserChecks.length > 0"
          title="Проверить Docker, образ, сеть и порты браузера"
          @click="toggleBrowserDiag"
        ><span aria-hidden="true">🩺</span><span class="browser-tool-label">Диагностика</span></button>
        <button
          class="browser-tool"
          type="button"
          :disabled="browserPagesBusy"
          :aria-pressed="browserPagesOpen"
          title="Стартовые страницы браузера"
          @click="toggleBrowserPages"
        ><span aria-hidden="true">🏠</span><span class="browser-tool-label">Стартовые</span></button>
        <button
          class="browser-tool browser-tool-danger"
          type="button"
          :disabled="browserBusy"
          title="Очистить профиль: сбросить все входы на сайты"
          @click="resetBrowserProfileWindow"
        ><span aria-hidden="true">⟲</span><span class="browser-tool-label">Очистить профиль</span></button>
        <button
          class="browser-tool browser-tool-danger"
          type="button"
          :disabled="browserBusy"
          title="Остановить браузер на сервере (вкладки закроются, логины сохранятся)"
          @click="stopBrowserWindow"
        ><span aria-hidden="true">■</span><span class="browser-tool-label">Остановить</span></button>
        <button
          class="browser-tool browser-tool-close"
          type="button"
          aria-label="Скрыть окно"
          title="Скрыть окно (браузер продолжит работать)"
          @click="closeBrowserWindow"
        ><span aria-hidden="true">×</span></button>
      </div>
    </header>
    <p v-if="browserBusy && !browserUrl" class="browser-status">Запускаем браузер…</p>
    <p v-if="browserError" class="connection-error browser-status" role="alert">{{ browserError }}</p>
    <p v-if="browserWarning" class="browser-status browser-warning" role="status">⚠ {{ browserWarning }}</p>
    <div v-if="browserPagesOpen" class="browser-diag">
      <label class="browser-status" for="browser-start-pages">Стартовые страницы: по одному адресу в строке, до 10. Пусто — новая вкладка.</label>
      <textarea id="browser-start-pages" v-model="browserPagesText" class="browser-pages" rows="3" spellcheck="false" placeholder="https://example.com/"></textarea>
      <p v-if="browserPagesNote" class="browser-status" role="status">{{ browserPagesNote }}</p>
      <div class="browser-diag-actions">
        <button type="button" class="button connection-refresh" :disabled="browserPagesBusy" @click="saveBrowserPages">Сохранить</button>
        <button type="button" class="button connection-refresh" @click="browserPagesOpen = false">Закрыть</button>
      </div>
    </div>
    <div v-if="browserChecks.length || browserDiagBusy || (browserError && !browserBusy)" class="browser-diag">
      <p v-if="browserDiagBusy" class="browser-status">Проверяем…</p>
      <ul v-if="browserChecks.length" class="browser-checks">
        <li v-for="check in browserChecks" :key="check.id" :class="{ bad: !check.ok }">
          <span aria-hidden="true">{{ check.ok ? '✓' : '✗' }}</span> {{ check.text }}
        </li>
      </ul>
      <div class="browser-diag-actions">
        <button v-if="!browserUrl" type="button" class="button connection-refresh" :disabled="browserBusy" @click="openBrowserWindow">Повторить запуск</button>
        <button type="button" class="button connection-refresh" :disabled="browserDiagBusy" @click="loadBrowserDiag">Проверить снова</button>
      </div>
    </div>
    <iframe
      v-if="browserUrl"
      class="browser-frame"
      :src="browserUrl"
      title="Браузер на сервере"
      allow="clipboard-read; clipboard-write; autoplay; fullscreen"
      referrerpolicy="no-referrer"
    ></iframe>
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
.connection-copy, .connection-error { margin: 0; color: var(--muted); font-size: .85rem; line-height: 1.5; }
.connection-error { color: var(--danger-ink); }
.connection-refresh { border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
.connection-refresh:hover:not(:disabled), .connection-close:hover:not(:disabled) { background: var(--soft); }
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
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
.browser-shell { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; background: var(--panel); }
.browser-shell:fullscreen { width: 100vw; height: 100vh; }
.browser-bar {
  display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 6px 12px;
  padding: 8px 10px 8px 14px; border-bottom: 1px solid var(--line); background: var(--soft-2);
}
.browser-title { margin: 0; font-size: 1rem; font-weight: 650; white-space: nowrap; }
.browser-note { flex: 1; min-width: 0; overflow: hidden; color: var(--muted); font-size: .78rem; text-overflow: ellipsis; white-space: nowrap; }
.browser-tools { display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }
.browser-tool {
  display: inline-flex; align-items: center; gap: 6px; min-height: 34px; padding: 5px 11px;
  border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel);
  color: var(--ink); font: inherit; font-size: .85rem; font-weight: 600;
}
.browser-tool [aria-hidden] { font-size: 1.05rem; line-height: 1; }
.browser-tool:hover:not(:disabled) { border-color: var(--focus); background: var(--soft); }
.browser-tool[aria-pressed="true"] { border-color: var(--focus); background: var(--soft); box-shadow: inset 0 0 0 1px var(--focus); }
.browser-tool:disabled { opacity: .5; }
.browser-tool-danger { color: var(--danger-ink); }
.browser-tool-danger:hover:not(:disabled) { border-color: var(--danger); background: var(--danger-bg); }
.browser-tool-close { width: 34px; padding: 0; justify-content: center; font-size: 1.2rem; }
.browser-status { margin: 12px 14px 0; color: var(--muted); }
.browser-warning { color: var(--danger); }
.browser-diag { margin: 10px 14px 0; display: grid; gap: 10px; }
.browser-checks { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; font-size: 13px; color: var(--muted); }
.browser-checks li span { display: inline-block; width: 1.2em; }
.browser-checks li.bad { color: var(--danger); }
.browser-diag-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.browser-pages { width: 100%; box-sizing: border-box; font: 13px/1.4 ui-monospace, monospace; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: inherit; resize: vertical; }
.browser-shell .browser-frame { flex: 1; width: 100%; height: auto; min-height: 0; border: 0; border-radius: 0; background: #000; }
@media (max-width: 900px) {
  .browser-tool-label { display: none; }
  .browser-tool { width: 34px; padding: 0; justify-content: center; }
  .browser-note { display: none; }
}
@media (max-width: 730px) {
  .connection-dialog.browser-dialog { width: 100vw; height: 100dvh; margin: 0; border: 0; border-radius: 0; resize: none; }
}
</style>
