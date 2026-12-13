<script setup lang="ts">
// Совместимый сервис (0.9.4): свой адрес API в формате Anthropic вместо api.anthropic.com.
// Компонент только собирает настройки; сохраняет их общая кнопка «Сохранить» в форме подключения.
// Кнопки «Модели» и «Проверка связи» берут адрес из формы, а ключ — уже сохранённый на сервере.
type ProviderAuth = 'bearer' | 'x-api-key'
type ProviderSettings = {
  baseUrl: string; auth: ProviderAuth; model?: string
  opusModel?: string; sonnetModel?: string; haikuModel?: string; subagentModel?: string; compat?: boolean
}
type ProviderModel = { id: string; label: string; claude: boolean }

const props = defineProps<{ modelValue: ProviderSettings | null; saved: ProviderSettings | null; disabled?: boolean; keySaved: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: ProviderSettings | null]; expired: [] }>()

const slotKeys = ['opusModel', 'sonnetModel', 'haikuModel', 'subagentModel'] as const
const slotLabels: Record<typeof slotKeys[number], string> = {
  opusModel: 'Слот Opus', sonnetModel: 'Слот Sonnet', haikuModel: 'Слот Haiku (служебные запросы)', subagentModel: 'Субагенты',
}

function emptyForm() {
  return { baseUrl: '', auth: 'bearer' as ProviderAuth, model: '', opusModel: '', sonnetModel: '', haikuModel: '', subagentModel: '', compat: false }
}

const enabled = ref(false)
const form = ref(emptyForm())
const models = ref<ProviderModel[]>([])
const busy = ref<'models' | 'test' | null>(null)
const note = ref('')
const noteError = ref(false)
const showSlots = ref(false)
const claudeModels = computed(() => models.value.filter(model => model.claude))
const otherModels = computed(() => models.value.filter(model => !model.claude))
const mainIsClaude = computed(() => !form.value.model || /claude/i.test(form.value.model))

function fill(provider: ProviderSettings | null) {
  enabled.value = Boolean(provider)
  form.value = { ...emptyForm(), ...(provider ?? {}), compat: Boolean(provider?.compat) }
  showSlots.value = slotKeys.some(key => Boolean(provider?.[key]))
}

// Тот же порядок полей и те же правила, что у сервера (connection-settings.ts), чтобы сравнение «изменено» было точным.
function build(): ProviderSettings | null {
  const value = form.value
  if (!enabled.value || !value.baseUrl.trim()) return null
  const result: ProviderSettings = { baseUrl: value.baseUrl.trim(), auth: value.auth }
  for (const key of ['model', ...slotKeys] as const) {
    const model = value[key].trim()
    if (model) result[key] = model
  }
  if (value.compat) result.compat = true
  return result
}

watch(() => props.saved, (saved) => {
  fill(saved)
  if (saved && !models.value.length) void loadModels(true)
}, { immediate: true })
watch([enabled, form], () => emit('update:modelValue', build()), { deep: true })

async function post<T>(url: string, body: object): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (response.status === 401) {
    emit('expired')
    throw new Error('Сессия закончилась.')
  }
  let data: unknown = null
  try { data = await response.json() } catch { /* тело не JSON */ }
  if (!response.ok) {
    const message = (data as { message?: unknown } | null)?.message
    throw new Error(typeof message === 'string' && /[а-яё]/i.test(message) ? message.slice(0, 300) : 'Сервер ответил ' + response.status + '.')
  }
  return data as T
}

function target() {
  return { baseUrl: form.value.baseUrl.trim(), auth: form.value.auth }
}

async function loadModels(quiet = false) {
  if (busy.value || !form.value.baseUrl.trim()) return
  busy.value = 'models'
  if (!quiet) { note.value = ''; noteError.value = false }
  try {
    const response = await post<{ models: ProviderModel[] }>('/api/settings/provider-models', { ...target(), fresh: !quiet })
    models.value = response.models
    if (!quiet) note.value = 'Моделей: ' + response.models.length + ', из них Claude: ' + claudeModels.value.length + '.'
  } catch (caught) {
    if (!quiet) { noteError.value = true; note.value = caught instanceof Error ? caught.message : 'Список моделей не получен.' }
  } finally {
    busy.value = null
  }
}

async function checkLink() {
  const model = form.value.model.trim() || form.value.sonnetModel.trim() || form.value.opusModel.trim()
  if (busy.value) return
  if (!model) { noteError.value = true; note.value = 'Укажите основную модель.'; return }
  busy.value = 'test'
  note.value = ''
  noteError.value = false
  try {
    const result = await post<{ ok: boolean; model: string; message: string }>('/api/settings/provider-test', { ...target(), model })
    noteError.value = !result.ok
    note.value = result.ok ? 'Связь есть. Модель: ' + result.model + '. ' + result.message : 'Ошибка: ' + result.message
  } catch (caught) {
    noteError.value = true
    note.value = caught instanceof Error ? caught.message : 'Проверка не удалась.'
  } finally {
    busy.value = null
  }
}

// Haiku-слот у многих сервисов обязателен: служебные запросы Claude Code идут в Haiku.
function fillSlotsFromMain() {
  const main = form.value.model.trim()
  if (!main) return
  for (const key of slotKeys) if (!form.value[key]) form.value[key] = main
  showSlots.value = true
}
</script>

<template>
  <div class="provider">
    <label class="provider-toggle">
      <input v-model="enabled" type="checkbox" :disabled="disabled">
      <span>
        <strong>Совместимый сервис</strong>
        <small>Свой адрес API в формате Anthropic (посредники, свой прокси). Без галочки — api.anthropic.com.</small>
      </span>
    </label>

    <fieldset v-if="enabled" class="provider-fields" :disabled="disabled">
      <div class="provider-row">
        <label for="provider-url">Адрес API</label>
        <input id="provider-url" v-model="form.baseUrl" type="url" inputmode="url" autocomplete="off" spellcheck="false" maxlength="300" placeholder="https://example.com — без /v1">
      </div>
      <div class="provider-row">
        <label for="provider-auth">Как передавать ключ</label>
        <select id="provider-auth" v-model="form.auth">
          <option value="bearer">Authorization: Bearer (ANTHROPIC_AUTH_TOKEN)</option>
          <option value="x-api-key">x-api-key (ANTHROPIC_API_KEY)</option>
        </select>
      </div>

      <div class="provider-buttons">
        <button class="button" type="button" :disabled="Boolean(busy) || !form.baseUrl.trim()" @click="loadModels()">
          {{ busy === 'models' ? 'Получаем…' : '⟳ Модели сервиса' }}
        </button>
        <button class="button" type="button" :disabled="Boolean(busy) || !form.baseUrl.trim() || !keySaved" @click="checkLink">
          {{ busy === 'test' ? 'Проверяем…' : '⚡ Проверка связи' }}
        </button>
      </div>
      <p v-if="!keySaved" class="provider-hint">Проверка связи работает с сохранённым ключом: введите ключ выше и нажмите «Сохранить». Список моделей многие сервисы отдают и без ключа.</p>
      <p v-else-if="saved && (saved.baseUrl !== form.baseUrl.trim() || saved.auth !== form.auth)" class="provider-hint">Адрес изменён: проверка идёт с новым адресом и сохранённым ключом.</p>
      <p v-if="note" :class="noteError ? 'provider-error' : 'provider-hint'" role="status">{{ note }}</p>

      <datalist id="provider-models">
        <option v-for="model in claudeModels" :key="model.id" :value="model.id">{{ model.label }}</option>
        <option v-for="model in otherModels" :key="model.id" :value="model.id">{{ model.label }} · не Claude</option>
      </datalist>
      <div class="provider-row">
        <label for="provider-model">Основная модель</label>
        <select v-if="models.length" id="provider-model" v-model="form.model">
          <option value="">— по умолчанию сервиса —</option>
          <optgroup v-if="claudeModels.length" label="Claude">
            <option v-for="model in claudeModels" :key="model.id" :value="model.id">{{ model.id }}</option>
          </optgroup>
          <optgroup v-if="otherModels.length" label="Другие (не Claude)">
            <option v-for="model in otherModels" :key="model.id" :value="model.id">{{ model.id }}</option>
          </optgroup>
          <option v-if="form.model && !models.some(model => model.id === form.model)" :value="form.model">{{ form.model }}</option>
        </select>
        <input v-else id="provider-model" v-model="form.model" list="provider-models" autocomplete="off" spellcheck="false" maxlength="120" placeholder="например claude-sonnet-5">
        <p v-if="!mainIsClaude" class="provider-error">Это не Claude: с инструментами агента (файлы, команды) модель может работать плохо.</p>
      </div>

      <button class="provider-more" type="button" :aria-expanded="showSlots" @click="showSlots = !showSlots">
        {{ showSlots ? '▾' : '▸' }} Модели для слотов Opus / Sonnet / Haiku и субагентов
      </button>
      <div v-if="showSlots" class="provider-slots">
        <p class="provider-hint">Пустой слот получит основную модель. Если у сервиса нет Haiku, слот Haiku обязателен — иначе служебные запросы падают.</p>
        <div v-for="key in slotKeys" :key="key" class="provider-row">
          <label :for="'provider-' + key">{{ slotLabels[key] }}</label>
          <input :id="'provider-' + key" v-model="form[key]" list="provider-models" autocomplete="off" spellcheck="false" maxlength="120" :placeholder="form.model || 'как основная'">
        </div>
        <button class="button" type="button" :disabled="!form.model.trim()" @click="fillSlotsFromMain">Заполнить пустые основной моделью</button>
      </div>

      <label class="provider-toggle">
        <input v-model="form.compat" type="checkbox">
        <span>
          <strong>Совместимый режим</strong>
          <small>Не отправлять экспериментальные beta-заголовки. Включите, если сервис отвечает 400 на обычные запросы.</small>
        </span>
      </label>
      <p class="provider-warning">
        Сервис видит всю переписку, файлы, которые читает агент, и вывод команд на сервере, а также может подменить ответ модели.
        Не отключайте подтверждения команд при работе через посредника.
      </p>
    </fieldset>
  </div>
</template>

<style scoped>
.provider { display: grid; gap: 10px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
.provider-toggle { display: flex; gap: 10px; align-items: flex-start; cursor: pointer; }
.provider-toggle input { margin-top: 4px; }
.provider-toggle span { display: grid; gap: 2px; }
.provider-toggle strong { color: var(--ink); font-size: .88rem; }
.provider-toggle small, .provider-hint { margin: 0; color: var(--muted); font-size: .8rem; line-height: 1.45; }
.provider-fields { display: grid; gap: 10px; margin: 0; padding: 0; border: 0; min-width: 0; }
.provider-row { display: grid; gap: 5px; }
.provider-row label { color: var(--ink); font-size: .82rem; font-weight: 650; }
.provider-row input, .provider-row select {
  width: 100%; min-height: 40px; padding: 7px 10px; border: 1px solid var(--line-strong);
  border-radius: 8px; background: var(--panel); color: var(--ink); font: inherit;
}
.provider-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.provider-more {
  justify-self: start; padding: 4px 0; border: 0; background: none; color: var(--ink);
  font: inherit; font-size: .84rem; cursor: pointer;
}
.provider-slots { display: grid; gap: 10px; padding: 10px; border: 1px solid var(--line); border-radius: 10px; }
.provider-slots > .button { justify-self: start; }
.provider-error { margin: 0; color: var(--danger-ink); font-size: .8rem; line-height: 1.45; }
.provider-warning {
  margin: 0; padding: 8px 10px; border-radius: 8px; background: color-mix(in srgb, var(--danger-ink) 8%, transparent);
  color: var(--ink); font-size: .78rem; line-height: 1.45;
}
</style>
