<script setup lang="ts">
// Вкладка «Доступ» (свой пароль и учётные записи), вынесена из app.vue в 0.9.7.
// Состояние вкладки живёт здесь. app.vue вызывает open() при открытии настроек,
// подтверждения и истёкшую сессию обрабатывает он же (события confirm/expired).
import type { InstanceStatus } from '~/utils/instance'
import { modeLabels, type AccessMode, type AccessModel, type Permissions, type WorkspaceUser } from '~/utils/access'
const props = defineProps<{
  currentUser: WorkspaceUser | null
  instance: InstanceStatus | null
  isAdmin: boolean
  reloadSession: () => Promise<void>
}>()
const emit = defineEmits<{
  expired: [caught: unknown]
  confirm: [state: { title: string; text: string; confirmLabel: string; run: () => Promise<void> }]
}>()
function expireSession(caught: unknown) {
  if (!(caught instanceof RequestError) || caught.status !== 401) return false
  emit('expired', caught)
  return true
}
const dateFormatter = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' })
function formatDate(value: string | number) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateFormatter.format(date)
}
// Вызывается из app.vue при открытии окна настроек.
function open() {
  passError.value = ''
  passDone.value = ''
  void refreshUsers()
}
defineExpose({ open })

const passCurrent = ref('')
const passNext = ref('')
const passRepeat = ref('')
const passBusy = ref(false)
const passError = ref('')
const passDone = ref('')
const minPassword = 10

async function changeOwnPassword() {
  if (passBusy.value) return
  passError.value = ''
  passDone.value = ''
  if (passNext.value.length < minPassword) { passError.value = 'Новый пароль: не короче ' + minPassword + ' символов.'; return }
  if (passNext.value !== passRepeat.value) { passError.value = 'Повтор не совпадает с новым паролем.'; return }
  passBusy.value = true
  try {
    await request('/api/auth/change-pass', 'POST', { current: passCurrent.value, next: passNext.value })
    passCurrent.value = ''
    passNext.value = ''
    passRepeat.value = ''
    passDone.value = 'Пароль изменён. На других устройствах нужно будет войти заново.'
  } catch (caught) {
    if (!expireSession(caught)) passError.value = errorText(caught, 'Не удалось сменить пароль.')
  } finally {
    passBusy.value = false
  }
}

type UserForm = {
  id: string
  username: string
  displayName: string
  password: string
  role: 'admin' | 'user'
  disabled: boolean
  primary: boolean
  permissions: Permissions
}
const usersList = ref<WorkspaceUser[]>([])
const usersBusy = ref(false)
const usersError = ref('')
const userForm = ref<UserForm | null>(null)
const userFormBusy = ref(false)
const userFormError = ref('')
const userFormDone = ref('')
const permissionModes: { value: AccessMode; label: string; danger?: boolean }[] = [
  { value: 'read', label: 'Читать проект' },
  // «Править черновик», «Сервер», AUTO и AUTO root здесь не выдаются: они доступны только главной учётке.
  // Черновик панели общий, и применяет его главная учётка от root.
]
const permissionModels: { value: AccessModel; label: string }[] = [
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
]

function freshPermissions(): Permissions {
  return { modes: ['chat'], models: ['sonnet', 'haiku'], maxEffort: 'medium', dailyLimit: 0, usage: false, server: false, update: false }
}

async function refreshUsers() {
  if (usersBusy.value || !props.isAdmin) return
  usersBusy.value = true
  usersError.value = ''
  try {
    usersList.value = (await request<{ users: WorkspaceUser[] }>('/api/users')).users
  } catch (caught) {
    if (!expireSession(caught)) usersError.value = errorText(caught, 'Не удалось загрузить учётные записи.')
  } finally {
    usersBusy.value = false
  }
}

function startNewUser() {
  userFormError.value = ''
  userFormDone.value = ''
  userForm.value = { id: '', username: '', displayName: '', password: '', role: 'user', disabled: false, primary: false, permissions: freshPermissions() }
}

function editUser(user: WorkspaceUser) {
  userFormError.value = ''
  userFormDone.value = ''
  userForm.value = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    password: '',
    role: user.role,
    disabled: user.disabled,
    primary: user.primary,
    permissions: JSON.parse(JSON.stringify(user.permissions)) as Permissions,
  }
}

function toggleListItem<T>(list: T[], item: T, on: boolean) {
  const index = list.indexOf(item)
  if (on && index < 0) list.push(item)
  if (!on && index >= 0) list.splice(index, 1)
}

async function saveUserForm() {
  const form = userForm.value
  if (!form || userFormBusy.value) return
  userFormError.value = ''
  userFormDone.value = ''
  if (!form.id && form.password.length < minPassword) {
    userFormError.value = 'Пароль: не короче ' + minPassword + ' символов.'
    return
  }
  if (form.id && form.password && form.password.length < minPassword) {
    userFormError.value = 'Новый пароль: не короче ' + minPassword + ' символов. Оставьте поле пустым, чтобы не менять.'
    return
  }
  if (!form.permissions.models.length) {
    userFormError.value = 'Отметьте хотя бы одну модель.'
    return
  }
  userFormBusy.value = true
  const body: Record<string, unknown> = {
    displayName: form.displayName,
    role: form.role,
    permissions: form.permissions,
    ...(form.password ? { password: form.password } : {}),
  }
  try {
    if (form.id) {
      await request('/api/users/' + encodeURIComponent(form.id), 'PATCH', { ...body, disabled: form.disabled })
      userFormDone.value = 'Сохранено. Если менялся пароль или роль, учётке нужно будет войти заново.'
      form.password = ''
    } else {
      const created = await request<{ user: WorkspaceUser }>('/api/users', 'POST', { ...body, username: form.username })
      editUser(created.user)
      userFormDone.value = 'Учётная запись создана. Передайте логин и пароль владельцу.'
    }
    await refreshUsers()
    // Свою учётку тоже могли изменить — обновляем права в интерфейсе.
    await props.reloadSession()
  } catch (caught) {
    if (!expireSession(caught)) userFormError.value = errorText(caught, 'Не удалось сохранить учётную запись.')
  } finally {
    userFormBusy.value = false
  }
}

function confirmDeleteUser(user: WorkspaceUser) {
  emit('confirm', {
    title: 'Удалить учётную запись?',
    text: '«' + user.displayName + '» (' + user.username + ') будет удалена вместе со всеми её чатами и файлами. Статистика расхода останется. Если нужно просто закрыть доступ — лучше отключите учётку.',
    confirmLabel: 'Удалить',
    run: async () => {
      await request('/api/users/' + encodeURIComponent(user.id), 'DELETE')
      if (userForm.value?.id === user.id) userForm.value = null
      await refreshUsers()
    },
  })
}

function userSummary(user: WorkspaceUser) {
  if (user.role === 'admin') return 'Администратор · всё разрешено'
  const p = user.permissions
  const modes = p.modes.filter(mode => mode !== 'chat').map(mode => modeLabels[mode])
  return [
    modes.length ? 'чат + ' + modes.join(', ') : 'только чат',
    p.models.map(model => permissionModels.find(item => item.value === model)?.label ?? model).join('/'),
    p.dailyLimit ? p.dailyLimit + ' отв./сутки' : '',
  ].filter(Boolean).join(' · ')
}
</script>

<template>
  <section id="settings-panel-access" role="tabpanel" class="system-info access-panel" aria-labelledby="access-title">
    <h3 id="access-title">Моя учётная запись</h3>
    <p v-if="currentUser" class="connection-copy">
      <strong>{{ currentUser.displayName }}</strong> · логин <code>{{ currentUser.username }}</code>
      · {{ currentUser.role === 'admin' ? 'администратор' : 'пользователь' }}
    </p>
    <p v-if="instance" class="connection-copy">
      Версия панели: <strong>{{ instance.version }}</strong><span v-if="instance.revision"> ({{ instance.revision }})</span>
      <template v-if="instance.update && instance.updateAvailable"> · доступна {{ instance.latest }}</template>
    </p>
    <form class="access-pass" autocomplete="on" @submit.prevent="changeOwnPassword">
      <input type="text" name="username" autocomplete="username" :value="currentUser?.username ?? ''" hidden readonly>
      <label>Текущий пароль
        <input v-model="passCurrent" type="password" autocomplete="current-password" maxlength="512" required>
      </label>
      <label>Новый пароль <small>не короче 10 символов</small>
        <input v-model="passNext" type="password" autocomplete="new-password" maxlength="512" required>
      </label>
      <label>Повторите новый пароль
        <input v-model="passRepeat" type="password" autocomplete="new-password" maxlength="512" required>
      </label>
      <p v-if="passError" class="connection-error" role="alert">{{ passError }}</p>
      <p v-if="passDone" class="connection-success" role="status">{{ passDone }}</p>
      <div class="connection-actions">
        <button class="button primary" type="submit" :disabled="passBusy || !passCurrent || !passNext">
          {{ passBusy ? 'Меняем…' : 'Сменить пароль' }}
        </button>
      </div>
    </form>

    <template v-if="isAdmin">
      <div class="system-heading access-users-heading">
        <h3>Учётные записи</h3>
        <button class="button connection-refresh" type="button" :disabled="usersBusy" @click="startNewUser">+ Новая учётка</button>
      </div>
      <p class="connection-copy">
        Каждый видит только свои чаты и файлы. Новая учётка по умолчанию может только обычный чат.
        Права проверяет сервер, их нельзя обойти из браузера.
      </p>
      <p v-if="usersError" class="connection-error" role="alert">{{ usersError }}</p>
      <ul class="user-list">
        <li v-for="item in usersList" :key="item.id" :class="{ 'user-disabled': item.disabled, 'user-selected': userForm?.id === item.id }">
          <button type="button" class="user-open" @click="editUser(item)">
            <span class="user-name">
              {{ item.displayName }} <code>{{ item.username }}</code>
              <span v-if="item.primary" class="user-tag">главная</span>
              <span v-if="item.id === currentUser?.id" class="user-tag">вы</span>
              <span v-if="item.disabled" class="user-tag user-tag-off">отключена</span>
            </span>
            <span class="user-meta">
              {{ userSummary(item) }}
              · сегодня ответов: {{ item.answersToday ?? 0 }}
              · вход: {{ item.lastLoginAt ? formatDate(item.lastLoginAt) : 'не входил' }}
            </span>
          </button>
          <button
            v-if="!item.primary && item.id !== currentUser?.id"
            type="button"
            class="user-delete"
            :aria-label="'Удалить ' + item.username"
            title="Удалить учётку"
            @click="confirmDeleteUser(item)"
          >×</button>
        </li>
      </ul>

      <form v-if="userForm" class="user-form" @submit.prevent="saveUserForm">
        <h4>{{ userForm.id ? 'Учётка «' + userForm.username + '»' : 'Новая учётная запись' }}</h4>
        <div class="user-form-grid">
          <label>Логин
            <input v-model="userForm.username" type="text" :disabled="Boolean(userForm.id)" maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="например, kid" required>
          </label>
          <label>Имя
            <input v-model="userForm.displayName" type="text" maxlength="60" autocomplete="off" placeholder="как показывать">
          </label>
          <label>{{ userForm.id ? 'Новый пароль' : 'Пароль' }} <small>{{ userForm.id ? 'пусто — не менять' : 'от 10 символов' }}</small>
            <input v-model="userForm.password" type="password" maxlength="512" autocomplete="new-password" :required="!userForm.id">
          </label>
          <label>Роль
            <select v-model="userForm.role" :disabled="userForm.primary || userForm.id === currentUser?.id">
              <option value="user">Пользователь</option>
              <option value="admin">Администратор</option>
            </select>
          </label>
        </div>
        <p v-if="userForm.role === 'admin' && !userForm.primary" class="role-note">
          Администратор управляет учётками и подключением, ему доступны все модели и режимы чтения и черновика.
          Режимы с доступом к серверу (Сервер, AUTO, AUTO root) есть только у главной учётки.
        </p>

        <fieldset v-if="userForm.role === 'user'" class="user-perms">
          <legend>Режимы</legend>
          <label class="perm-check"><input type="checkbox" checked disabled> Обычный чат</label>
          <label v-for="mode in permissionModes" :key="mode.value" class="perm-check" :class="{ 'perm-danger': mode.danger }">
            <input
              type="checkbox"
              :checked="userForm.permissions.modes.includes(mode.value)"
              @change="toggleListItem(userForm.permissions.modes, mode.value, ($event.target as HTMLInputElement).checked)"
            > {{ mode.label }}
          </label>
          <p class="perm-note">
            ⚡ Режимы «Сервер», AUTO и AUTO root (команды от root) доступны только главной учётке и выдать их нельзя.
          </p>
        </fieldset>
        <fieldset v-if="userForm.role === 'user'" class="user-perms">
          <legend>Модели и глубина</legend>
          <label v-for="model in permissionModels" :key="model.value" class="perm-check">
            <input
              type="checkbox"
              :checked="userForm.permissions.models.includes(model.value)"
              @change="toggleListItem(userForm.permissions.models, model.value, ($event.target as HTMLInputElement).checked)"
            > {{ model.label }}
          </label>
          <label class="perm-inline">Глубина не выше
            <select v-model="userForm.permissions.maxEffort">
              <option value="low">Быстро</option>
              <option value="medium">Вдумчиво</option>
              <option value="high">Глубоко</option>
            </select>
          </label>
        </fieldset>
        <fieldset v-if="userForm.role === 'user'" class="user-perms">
          <legend>Ограничения и вкладки</legend>
          <label class="perm-inline">Ответов в сутки
            <input v-model.number="userForm.permissions.dailyLimit" type="number" min="0" max="10000" step="1"> <small>0 — без ограничения</small>
          </label>
          <label class="perm-check"><input v-model="userForm.permissions.usage" type="checkbox"> Видеть лимиты подписки и свой расход</label>
          <label class="perm-check"><input v-model="userForm.permissions.server" type="checkbox"> Видеть вкладку «Сервер» (диск, память)</label>
        </fieldset>
        <fieldset v-if="currentUser?.primary && !userForm.primary" class="user-perms">
          <legend>Обслуживание</legend>
          <label class="perm-check"><input v-model="userForm.permissions.update" type="checkbox"> Обновлять панель (проверка и установка последней версии из репозитория)</label>
          <p class="perm-note">
            Ставится только последняя версия из вашего репозитория через cw-update, с автоматическим откатом.
            При обновлении панель перезапускается для всех. Право выдаёт только главная учётка.
          </p>
        </fieldset>
        <label v-if="userForm.id && !userForm.primary && userForm.id !== currentUser?.id" class="perm-check perm-danger">
          <input v-model="userForm.disabled" type="checkbox"> Отключить учётку (вход закрыт, текущий ответ остановится)
        </label>

        <p v-if="userFormError" class="connection-error" role="alert">{{ userFormError }}</p>
        <p v-if="userFormDone" class="connection-success" role="status">{{ userFormDone }}</p>
        <div class="connection-actions">
          <button class="button connection-refresh" type="button" :disabled="userFormBusy" @click="userForm = null">Закрыть</button>
          <button class="button primary" type="submit" :disabled="userFormBusy">
            {{ userFormBusy ? 'Сохраняем…' : userForm.id ? 'Сохранить' : 'Создать' }}
          </button>
        </div>
      </form>
    </template>
  </section>
</template>

<style scoped>
.connection-copy, .connection-error { margin: 0; color: var(--muted); font-size: .85rem; line-height: 1.5; }
.connection-error { color: var(--danger-ink); }
.connection-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.connection-refresh { border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
.connection-refresh:hover:not(:disabled), .connection-close:hover:not(:disabled) { background: var(--soft); }
.settings-dialog .connection-form,
.settings-dialog .system-info { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 16px 20px 20px; border-top: 0; }
.settings-dialog .system-heading h3 { font-size: .95rem; }
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
@media (max-width: 560px) {
  .settings-dialog .connection-form, .settings-dialog .system-info { padding: 14px; }
}
</style>
