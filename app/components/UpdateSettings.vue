<script setup lang="ts">
// Вкладка «Обновления» (версия, обновление с GitHub, домен), вынесена из app.vue в 0.9.7.
// Состояние instance живёт в app.vue: его используют шапка, первый вход и вкладка «Доступ».
import type { InstanceStatus } from '~/utils/instance'
defineProps<{ instance: InstanceStatus | null; busy: '' | 'check' | 'update' | 'domain'; error: string; restarted: boolean }>()
const domain = defineModel<string>('domain', { required: true })
const emit = defineEmits<{ check: []; update: []; domain: [useIp: boolean] }>()

function reloadPage() {
  window.location.reload()
}

function formatStamp(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
}
</script>

<template>
  <section id="settings-panel-updates" role="tabpanel" class="system-info" aria-labelledby="updates-title">
    <h3 id="updates-title">Версия и обновления</h3>
    <p v-if="!instance" class="connection-copy" role="status">Проверяем…</p>
    <template v-else>
      <dl class="system-facts">
        <dt>Установлена</dt>
        <dd>{{ instance.version }}<span v-if="instance.revision"> ({{ instance.revision }})</span></dd>
        <dt>На GitHub</dt>
        <dd>
          <template v-if="instance.latest">{{ instance.latest }}</template>
          <template v-else>—</template>
          <span v-if="instance.checkedAt"> · проверено {{ formatStamp(instance.checkedAt) }}</span>
        </dd>
        <template v-if="instance.repo">
          <dt>Репозиторий</dt>
          <dd><a :href="instance.repo" target="_blank" rel="noopener noreferrer">{{ instance.repo.replace('https://', '') }}</a></dd>
        </template>
      </dl>
      <p v-if="instance.tools === false" class="connection-error">
        На сервере нет скриптов обслуживания (<code>/opt/claude-workspace/bin</code>). Обновить панель отсюда не получится.
      </p>
      <p v-if="instance.checkError" class="connection-error">Последняя проверка не удалась: {{ instance.checkError }}</p>
      <p v-if="instance.updateAvailable" class="notice">
        Доступна версия <strong>{{ instance.latest }}</strong>.
        <a v-if="instance.repo" :href="instance.repo + '/releases/tag/' + instance.latest" target="_blank" rel="noopener noreferrer">Что нового</a>
      </p>
      <p v-else-if="instance.latest" class="connection-copy">У вас последняя версия.</p>
      <p class="connection-copy">
        Панель сама раз в сутки проверяет новые версии на GitHub, но ставит их только по кнопке. Во время обновления
        идущие ответы Claude доработают, база и настройки не меняются. Если новая версия не запустится, вернётся текущая.
      </p>
      <div class="connection-actions">
        <button class="button connection-refresh" type="button" :disabled="Boolean(busy) || instance.operation?.state === 'running'" @click="emit('check')">
          {{ busy === 'check' ? 'Проверяем…' : 'Проверить сейчас' }}
        </button>
        <button v-if="instance.updateAvailable" class="button primary" type="button" :disabled="Boolean(busy) || instance.operation?.state === 'running'" @click="emit('update')">
          {{ busy === 'update' ? 'Запускаем…' : 'Обновить до ' + instance.latest }}
        </button>
      </div>

      <template v-if="instance.manage">
      <h3>Адрес панели</h3>
      <dl class="system-facts">
        <dt>Сейчас</dt>
        <dd>{{ instance.origin || '—' }}</dd>
      </dl>
      <p class="connection-copy">
        Чтобы открыть панель по своему домену: у регистратора домена создайте <strong>A-запись</strong> (например, <code>chat</code>)
        с IP-адресом этого сервера, подождите 5–30 минут и впишите домен ниже. Сертификат Let's Encrypt панель получит сама.
        Порты 80 и 443 должны быть открыты.
      </p>
      <form class="agent-form" @submit.prevent="emit('domain', false)">
        <div class="agent-form-row">
          <label class="agent-field agent-field-grow">
            <span>Домен</span>
            <input v-model="domain" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="chat.example.ru" maxlength="253">
          </label>
        </div>
        <div class="connection-actions">
          <button class="button primary" type="submit" :disabled="Boolean(busy) || instance.operation?.state === 'running'">
            {{ busy === 'domain' ? 'Запускаем…' : 'Перевести на домен' }}
          </button>
          <button v-if="instance.domain" class="button connection-refresh" type="button" :disabled="Boolean(busy) || instance.operation?.state === 'running'" @click="emit('domain', true)">
            Вернуть адрес по IP
          </button>
        </div>
      </form>
      </template>

      <template v-if="instance.operation">
        <h3>Последняя операция</h3>
        <p :class="instance.operation.state === 'error' ? 'connection-error' : 'connection-copy'" role="status">
          {{ instance.operation.kind === 'update' ? 'Обновление' : instance.operation.kind === 'domain' ? 'Смена адреса' : 'Операция' }}:
          <template v-if="instance.operation.state === 'running'"><span class="loading-symbol" aria-hidden="true"></span> идёт…</template>
          <template v-else-if="instance.operation.state === 'ok'">готово.</template>
          <template v-else>ошибка.</template>
          {{ instance.operation.message }}
          <span class="connection-copy"> ({{ formatStamp(instance.operation.at) }})</span>
        </p>
        <div v-if="restarted" class="connection-actions">
          <button class="button primary" type="button" @click="reloadPage">Панель обновлена — перезагрузить страницу</button>
        </div>
      </template>
      <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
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
