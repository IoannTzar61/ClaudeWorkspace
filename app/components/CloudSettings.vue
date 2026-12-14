<script setup lang="ts">
// Вкладка «Облако» в настройках (0.9.0–0.9.4), вынесена из app.vue в 0.9.7.
// Окно выбора файла (cloudDialog) осталось в app.vue: оно связано с вложениями чата.
type CloudRemote = { name: string; type: string }
const props = defineProps<{
  cloud: { installed: boolean; version: string | null; remotes: CloudRemote[] } | null
  reload: () => Promise<void>
}>()
const emit = defineEmits<{
  expired: [caught: unknown]
  confirm: [state: { title: string; text: string; confirmLabel: string; run: () => Promise<void> }]
  open: [remote: string, path: string, kind: 'attach' | 'backup']
  'browser-open': []
  'browser-close': []
}>()
function expireSession(caught: unknown) {
  if (!(caught instanceof RequestError) || caught.status !== 401) return false
  emit('expired', caught)
  return true
}
const loadCloud = () => props.reload()

const cloudForm = ref({ name: '', kind: 'yandex-webdav', user: '', pass: '', url: '', token: '' })
const cloudFormBusy = ref(false)
const cloudFormError = ref('')
const cloudKinds = [
  { value: 'yandex-webdav', label: 'Яндекс.Диск (пароль приложения)' },
  { value: 'yandex-oauth', label: 'Яндекс.Диск (вход в аккаунт)' },
  { value: 'google-drive', label: 'Google Drive (вход в аккаунт)' },
  { value: 'mailru', label: 'Облако Mail.ru (пароль приложения)' },
  { value: 'webdav', label: 'Другой WebDAV (Nextcloud и т. п.)' },
]

async function addCloudRemote() {
  cloudFormBusy.value = true
  cloudFormError.value = ''
  try {
    await request('/api/cloud/remotes', 'POST', cloudForm.value)
    cloudForm.value = { name: '', kind: cloudForm.value.kind, user: '', pass: '', url: '', token: '' }
    await loadCloud()
  } catch (caught) {
    if (!expireSession(caught)) cloudFormError.value = errorText(caught, 'Не удалось подключить диск.')
  } finally {
    cloudFormBusy.value = false
  }
}

type CloudOAuthJob = { id: string; kind: string; name: string; status: string; message: string; startedAt: number }
const cloudOAuth = ref<CloudOAuthJob | null>(null)
const cloudOAuthUrl = ref('')
let cloudOAuthTimer: ReturnType<typeof setInterval> | null = null
const cloudOAuthActive = computed(() => !!cloudOAuth.value && ['starting', 'waiting', 'exchanging'].includes(cloudOAuth.value.status))

function stopCloudOAuthPoll() {
  if (cloudOAuthTimer) clearInterval(cloudOAuthTimer)
  cloudOAuthTimer = null
}

async function pollCloudOAuth() {
  try {
    const job = (await request<{ job: CloudOAuthJob | null }>('/api/cloud/oauth/status')).job
    cloudOAuth.value = job
    if (!job || !['starting', 'waiting', 'exchanging'].includes(job.status)) {
      stopCloudOAuthPoll()
      if (job?.status === 'done') {
        cloudForm.value = { name: '', kind: cloudForm.value.kind, user: '', pass: '', url: '', token: '' }
        emit('browser-close')
        await loadCloud()
      }
    }
  } catch (caught) {
    stopCloudOAuthPoll()
    if (!expireSession(caught)) cloudFormError.value = errorText(caught, 'Не удалось узнать состояние входа.')
  }
}

/** v0.9.4 (2.9): вход в Google/Яндекс во встроенном браузере сервера, токен rclone получает сам. */
async function startCloudOAuth() {
  cloudFormError.value = ''
  cloudOAuthUrl.value = ''
  cloudFormBusy.value = true
  try {
    cloudOAuth.value = (await request<{ job: CloudOAuthJob }>('/api/cloud/oauth/start', 'POST', { kind: cloudForm.value.kind, name: cloudForm.value.name })).job
    if (cloudOAuth.value.status === 'waiting') emit('browser-open')
    stopCloudOAuthPoll()
    cloudOAuthTimer = setInterval(() => { void pollCloudOAuth() }, 2000)
  } catch (caught) {
    if (!expireSession(caught)) cloudFormError.value = errorText(caught, 'Не удалось начать вход.')
  } finally {
    cloudFormBusy.value = false
  }
}

async function completeCloudOAuth() {
  if (!cloudOAuth.value) return
  try {
    cloudOAuth.value = (await request<{ job: CloudOAuthJob }>('/api/cloud/oauth/complete', 'POST', { id: cloudOAuth.value.id, url: cloudOAuthUrl.value })).job
    await pollCloudOAuth()
  } catch (caught) {
    if (!expireSession(caught)) cloudFormError.value = errorText(caught, 'Адрес не подошёл.')
  }
}

async function cancelCloudOAuth() {
  if (!cloudOAuth.value) return
  try {
    cloudOAuth.value = (await request<{ job: CloudOAuthJob }>('/api/cloud/oauth/cancel', 'POST', { id: cloudOAuth.value.id })).job
  } catch { /* состояние обновит следующий опрос */ }
  stopCloudOAuthPoll()
}
onBeforeUnmount(stopCloudOAuthPoll)

function askRemoveCloudRemote(name: string) {
  emit('confirm', {
    title: 'Отключить диск?',
    text: `Диск «${name}» будет отключён от панели, ключ доступа удалится с сервера. Файлы в самом облаке не пострадают.`,
    confirmLabel: 'Отключить',
    run: async () => {
      await request('/api/cloud/remotes/' + encodeURIComponent(name), 'DELETE')
      await loadCloud()
    },
  })
}
</script>

<template>
  <section id="settings-panel-cloud" role="tabpanel" class="system-info" aria-labelledby="cloud-title">
    <h3 id="cloud-title">Облачные диски</h3>
    <p v-if="!cloud" class="connection-copy" role="status">Проверяем…</p>
    <template v-else-if="!cloud.installed">
      <p class="connection-copy">
        Для облака нужна программа <strong>rclone</strong>, а на сервере её пока нет.
        Попросите Claude в режиме «Сервер» установить её в <code>/opt/claude-workspace/rclone</code>, затем откройте эту вкладку снова.
      </p>
    </template>
    <template v-else>
      <p class="connection-copy">rclone {{ cloud.version }}. Ключи доступа хранятся только на сервере. Облако доступно только главной учётной записи.</p>

      <details class="cloud-help">
        <summary>Пошаговая инструкция: что скачать и что нажимать</summary>
        <div class="cloud-help-body">
          <p>На сервере rclone уже установлен. Пароли и токены вводите только в форму ниже, в чат их не отправляйте.</p>

          <h4>Яндекс.Диск — пароль приложения (скачивать ничего не нужно)</h4>
          <ol>
            <li>Откройте <a href="https://id.yandex.ru/security/app-passwords" target="_blank" rel="noopener noreferrer">id.yandex.ru/security/app-passwords</a> и войдите в свой аккаунт.</li>
            <li>Создайте пароль приложения типа «Файлы» (WebDAV), назовите его, например, «Claude Workspace».</li>
            <li>Скопируйте пароль сразу: повторно Яндекс его не покажет.</li>
            <li>Ниже выберите тип «Яндекс.Диск» с паролем приложения, имя <code>yadisk</code>, логин Яндекса и этот пароль. Нажмите «Подключить».</li>
          </ol>

          <h4>Google Drive (и Яндекс через OAuth) — токен со своего компьютера</h4>
          <ol>
            <li>На своём ПК откройте <a href="https://rclone.org/downloads/" target="_blank" rel="noopener noreferrer">rclone.org/downloads</a>.</li>
            <li><strong>Windows:</strong> скачайте архив «Windows / Intel/AMD 64 Bit», щёлкните по нему правой кнопкой → «Извлечь все».</li>
            <li>Откройте извлечённую папку, в которой лежит <code>rclone.exe</code>. Щёлкните по адресной строке проводника, напишите <code>cmd</code> и нажмите Enter — откроется чёрное окно.</li>
            <li>Вставьте команду и нажмите Enter:<pre>rclone.exe authorize "drive"</pre>Для Яндекса вместо <code>"drive"</code> напишите <code>"yandex"</code>.</li>
            <li><strong>macOS или Linux:</strong> распакуйте архив для своей системы, откройте терминал в этой папке и выполните:<pre>./rclone authorize "drive"</pre></li>
            <li>Откроется браузер. Войдите в аккаунт и разрешите доступ. Если браузер не открылся, скопируйте в него ссылку <code>http://127.0.0.1:53682/…</code> из окна.</li>
            <li>В окне появится строка вида <code>{"access_token":"…","expiry":"…"}</code> между пометками «Paste the following…» и «End paste». Скопируйте её целиком, от <code>{</code> до <code>}</code>, без самих пометок.</li>
            <li>В Windows: выделите мышью и нажмите Enter (или Ctrl+C). Если строка перенесена на несколько строк, проверьте, что скопирована вся.</li>
            <li>Ниже выберите тип диска, впишите имя (например, <code>gdrive</code>), вставьте строку в поле «Токен» и нажмите «Подключить».</li>
            <li>После подключения rclone на своём ПК можно удалить.</li>
          </ol>
          <p>Токен даёт панели доступ ко всему диску. Отозвать его можно в <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">настройках аккаунта Google</a>.</p>

          <h4>Облако Mail.ru</h4>
          <ol>
            <li>Откройте <a href="https://account.mail.ru/user/2-step-auth/passwords/" target="_blank" rel="noopener noreferrer">пароли для внешних приложений</a>.</li>
            <li>Создайте пароль с доступом к Облаку и скопируйте его.</li>
            <li>Ниже выберите «Облако Mail.ru», впишите имя <code>mailru</code>, полный адрес почты и этот пароль.</li>
            <li>Если вход отклоняется, проверьте, разрешает ли ваш тариф Mail.ru доступ из сторонних программ.</li>
          </ol>

          <h4>Другой WebDAV (Nextcloud и т. п.)</h4>
          <ol>
            <li>В своём облаке найдите адрес WebDAV (в Nextcloud: «Файлы» → «Настройки» внизу слева) и создайте пароль приложения.</li>
            <li>Ниже выберите «Другой WebDAV», впишите адрес, начинающийся с <code>https://</code>, логин и пароль.</li>
          </ol>

          <h4>После подключения</h4>
          <ul>
            <li>«Открыть» у диска — проверка: должен появиться список папок.</li>
            <li>Кнопка ☁ рядом с 📎 прикладывает файл из облака к сообщению (до 25 МБ).</li>
            <li>«☁ В облако» у файла в чате сохраняет его на диск.</li>
            <li>«Резервная копия базы» сохраняет чаты и настройки панели в выбранную папку.</li>
          </ul>

          <h4>Если не получилось</h4>
          <ul>
            <li>401 или «unauthorized»: нужен именно пароль приложения, а не обычный пароль.</li>
            <li>«Токен должен быть JSON»: скопирована не вся строка или вместе с пометками.</li>
            <li>Нет ответа за 2 минуты: повторите позже; если повторяется, пришлите текст ошибки в чат.</li>
          </ul>
        </div>
      </details>
      <ul v-if="cloud.remotes.length" class="cloud-remotes">
        <li v-for="remote in cloud.remotes" :key="remote.name">
          <span><strong>{{ remote.name }}</strong> <small>{{ remote.type }}</small></span>
          <span class="cloud-remote-actions">
            <button type="button" class="button connection-refresh" @click="emit('open', remote.name, '', 'attach')">Открыть</button>
            <button type="button" class="button connection-refresh" @click="emit('open', remote.name, 'claude-workspace-backup', 'backup')">Резервная копия базы</button>
            <button type="button" class="button connection-refresh cloud-remove" @click="askRemoveCloudRemote(remote.name)">Отключить</button>
          </span>
        </li>
      </ul>
      <p v-else class="connection-copy">Дисков пока нет. Подключите первый ниже.</p>

      <h3>Подключить диск</h3>
      <form class="agent-form" @submit.prevent="addCloudRemote">
        <div class="agent-form-row">
          <label class="agent-field agent-field-grow">
            Тип
            <select v-model="cloudForm.kind" class="chip-select">
              <option v-for="kind in cloudKinds" :key="kind.value" :value="kind.value">{{ kind.label }}</option>
            </select>
          </label>
          <label class="agent-field">
            Имя <small>латиницей</small>
            <input v-model="cloudForm.name" type="text" maxlength="32" pattern="[A-Za-z0-9][A-Za-z0-9_\-]*" placeholder="yadisk" required autocomplete="off">
          </label>
        </div>
        <template v-if="cloudForm.kind === 'yandex-webdav' || cloudForm.kind === 'mailru' || cloudForm.kind === 'webdav'">
          <label v-if="cloudForm.kind === 'webdav'" class="agent-field">
            Адрес WebDAV
            <input v-model="cloudForm.url" type="url" placeholder="https://cloud.example.com/remote.php/dav/files/user/" required autocomplete="off">
          </label>
          <div class="agent-form-row">
            <label class="agent-field agent-field-grow">
              {{ cloudForm.kind === 'mailru' ? 'Почта' : 'Логин' }}
              <input v-model="cloudForm.user" type="text" required autocomplete="off">
            </label>
            <label class="agent-field agent-field-grow">
              {{ cloudForm.kind === 'webdav' ? 'Пароль' : 'Пароль приложения' }}
              <input v-model="cloudForm.pass" type="password" required autocomplete="new-password">
            </label>
          </div>
          <p v-if="cloudForm.kind === 'yandex-webdav'" class="connection-copy">
            Пароль приложения создаётся в Яндекс ID → «Безопасность» → «Пароли приложений» → «Файлы (WebDAV)». Обычный пароль от Яндекса не подойдёт.
          </p>
          <p v-else-if="cloudForm.kind === 'mailru'" class="connection-copy">
            Пароль приложения создаётся в настройках почты Mail.ru → «Безопасность» → «Пароли для внешних приложений».
          </p>
        </template>
        <template v-else>
          <div class="connection-copy">
            <p>
              <strong>Проще всего:</strong> впишите имя диска и войдите в аккаунт прямо во встроенном браузере сервера.
              Токен панель получит сама, вставлять ничего не нужно.
            </p>
            <div class="connection-actions">
              <button type="button" class="button primary" :disabled="cloudFormBusy || cloudOAuthActive || !cloudForm.name" @click="startCloudOAuth">🌐 Войти через встроенный браузер</button>
              <button v-if="cloudOAuthActive" type="button" class="button" @click="cancelCloudOAuth">Отменить вход</button>
              <button v-if="cloudOAuthActive && cloudOAuth?.status === 'waiting'" type="button" class="button" @click="emit('browser-open')">Показать браузер</button>
            </div>
            <p v-if="cloudOAuth" :class="cloudOAuth.status === 'error' ? 'connection-error' : ''" role="status">{{ cloudOAuth.message }}</p>
            <template v-if="cloudOAuth?.status === 'waiting'">
              <p><small>Если после входа браузер показал «Не удаётся получить доступ к сайту 127.0.0.1», а здесь ничего не изменилось, скопируйте адрес из его строки и вставьте сюда:</small></p>
              <div class="connection-actions">
                <input v-model="cloudOAuthUrl" type="text" placeholder="http://127.0.0.1:53682/?state=…&amp;code=…" autocomplete="off">
                <button type="button" class="button" :disabled="!cloudOAuthUrl" @click="completeCloudOAuth">Готово</button>
              </div>
            </template>
          </div>
          <p class="connection-copy"><small>Запасной способ: токен с вашего компьютера.</small></p>
          <label class="agent-field">
            Токен <small>JSON целиком</small>
            <textarea v-model="cloudForm.token" rows="3" required placeholder="{&quot;access_token&quot;:&quot;…&quot;,…}" />
          </label>
          <p class="connection-copy">
            Токен получают на своём компьютере с браузером: установите rclone и выполните
            <code>{{ cloudForm.kind === 'google-drive' ? 'rclone authorize "drive"' : 'rclone authorize "yandex"' }}</code>.
            Откроется вход в аккаунт, после него rclone напечатает JSON. Вставьте его сюда.
          </p>
        </template>
        <p v-if="cloudFormError" class="connection-error" role="alert">{{ cloudFormError }}</p>
        <div class="connection-actions">
          <button class="button primary" type="submit" :disabled="cloudFormBusy">{{ cloudFormBusy ? 'Подключаем…' : 'Подключить' }}</button>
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
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
@media (max-width: 560px) {
  .settings-dialog .connection-form, .settings-dialog .system-info { padding: 14px; }
}
</style>
