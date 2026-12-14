<script setup lang="ts">
// Экран входа: проверка сеанса, первый вход (пароль admin по ключу из ссылки установщика) и вход по паролю.
// Сессию, выход и загрузку рабочего пространства держит app.vue: сюда приходят результат проверки сеанса
// и что сделать после входа (afterLogin / afterSetup). Их ошибки показываются здесь, как раньше.
import type { Session } from '~/utils/session'

const props = defineProps<{
  loading: boolean
  session: Session | null
  afterLogin: () => Promise<void>
  afterSetup: () => Promise<void>
}>()
const emit = defineEmits<{ retry: [] }>()
// Общая с app.vue строка: туда же пишут «Сессия закончилась» и ошибка проверки сеанса.
const loginError = defineModel<string>('error', { required: true })

const loginBusy = ref(false)
const password = ref('')
const loginName = ref('')

const setupKey = ref('')
const setupPassword = ref('')
const setupPassword2 = ref('')
const setupBusy = ref(false)
const setupError = ref('')

/** Ключ первого входа забираем из адреса и сразу убираем из строки браузера и истории. */
function takeSetupKey() {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  const key = url.searchParams.get('key')
  if (!key) return
  setupKey.value = key
  url.searchParams.delete('key')
  window.history.replaceState(null, '', url.pathname + url.search + url.hash)
}

async function completeSetup() {
  if (setupBusy.value) return
  setupError.value = ''
  if ([...setupPassword.value].length < 12) { setupError.value = 'Пароль: от 12 символов.'; return }
  if (setupPassword.value !== setupPassword2.value) { setupError.value = 'Пароли не совпадают.'; return }
  setupBusy.value = true
  try {
    await request('/api/auth/setup', 'POST', { key: setupKey.value.trim(), password: setupPassword.value })
    setupPassword.value = ''
    setupPassword2.value = ''
    setupKey.value = ''
    try { localStorage.setItem('workspace-login', 'admin') } catch { /* приватный режим */ }
    await props.afterSetup()
  } catch (caught) {
    setupError.value = errorText(caught, 'Не удалось создать администратора.')
  } finally {
    setupBusy.value = false
  }
}

async function signIn() {
  if (!password.value || loginBusy.value) return
  loginBusy.value = true
  loginError.value = ''
  try {
    await request('/api/auth/login', 'POST', { username: loginName.value.trim(), password: password.value })
    password.value = ''
    try { localStorage.setItem('workspace-login', loginName.value.trim()) } catch { /* приватный режим */ }
    await props.afterLogin()
  } catch (caught) {
    loginError.value = errorText(caught, 'Не удалось войти. Попробуйте ещё раз.')
  } finally {
    loginBusy.value = false
  }
}

onMounted(() => {
  takeSetupKey()
  try {
    loginName.value = localStorage.getItem('workspace-login') ?? ''
  } catch { /* ignore */ }
})
</script>

<template>
  <main class="access-shell">
    <div class="access-intro">
      <div class="brand" aria-label="Claude Workspace">
        <span class="brand-mark"><BrandMark /></span>
        <span class="brand-word"><span><strong>Claude</strong> Workspace</span><small>рабочее пространство</small></span>
      </div>
      <div class="access-title">
        <div class="access-rule" aria-hidden="true"></div>
        <h1><span>Рабочее</span> <span>пространство</span> <span>для Claude.</span></h1>
        <p>Обсуждайте задачи, разбирайте код и возвращайтесь к предыдущим чатам.</p>
      </div>
    </div>

    <div class="access-content">
      <div v-if="loading" class="access-card" role="status">
        <span class="loading-symbol" aria-hidden="true"></span>
        <p>Проверяем сеанс…</p>
      </div>
      <div v-else class="access-card">
        <p class="section-label">CLAUDE WORKSPACE</p>
        <h2>{{ session?.setup ? 'Первый вход' : 'Вход' }}</h2>
        <p v-if="!session && loginError" class="notice notice-error" role="alert">{{ loginError }}</p>
        <button v-if="!session" class="button primary" type="button" @click="emit('retry')">Повторить проверку</button>
        <form v-else-if="session.setup" class="access-form" @submit.prevent="completeSetup">
          <p class="notice">Первый вход. Придумайте пароль главной учётной записи <strong>admin</strong>: у неё полный доступ к панели и серверу.</p>
          <template v-if="!setupKey">
            <label for="setup-key">Ключ из ссылки установщика</label>
            <input id="setup-key" v-model="setupKey" type="text" autocomplete="off" spellcheck="false" placeholder="Ключ после ?key= в ссылке" required>
          </template>
          <label for="setup-password">Новый пароль</label>
          <input id="setup-password" v-model="setupPassword" type="password" autocomplete="new-password" placeholder="От 12 символов" minlength="12" required>
          <label for="setup-password2">Повторите пароль</label>
          <input id="setup-password2" v-model="setupPassword2" type="password" autocomplete="new-password" placeholder="Ещё раз" minlength="12" required>
          <p v-if="setupError" class="notice notice-error" role="alert">{{ setupError }}</p>
          <button class="button primary" type="submit" :disabled="setupBusy || !setupPassword || !setupKey">
            {{ setupBusy ? 'Создаём…' : 'Создать администратора' }}
            <span aria-hidden="true">↗</span>
          </button>
          <p class="connection-copy">Логин для входа — <code>admin</code>. Пароль сохраните в менеджере паролей. Ссылка установщика после этого перестанет работать.</p>
        </form>
        <template v-else-if="!session.ready">
          <p class="notice">Пароль для входа ещё не настроен. Откройте ссылку, которую вывел установщик, или выполните на сервере <code>sudo cw-admin setup-link</code>.</p>
          <button class="button primary" type="button" @click="emit('retry')">Повторить проверку</button>
        </template>
        <form v-else class="access-form" @submit.prevent="signIn">
          <label for="login-name">Логин</label>
          <input
            id="login-name"
            v-model="loginName"
            type="text"
            name="username"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            maxlength="32"
            placeholder="admin (можно оставить пустым)"
          >
          <label for="password">Пароль</label>
          <input
            id="password"
            v-model="password"
            type="password"
            name="password"
            autocomplete="current-password"
            placeholder="Введите пароль"
            required
          >
          <p v-if="loginError" class="notice notice-error" role="alert">{{ loginError }}</p>
          <button class="button primary" type="submit" :disabled="loginBusy || !password">
            {{ loginBusy ? 'Входим…' : 'Войти' }}
            <span aria-hidden="true">↗</span>
          </button>
        </form>
      </div>
      <MadeBy class="access-made-by" />
    </div>
  </main>
</template>

<style scoped>
.connection-copy { margin: 0; color: var(--muted); font-size: .85rem; line-height: 1.5; }
</style>
