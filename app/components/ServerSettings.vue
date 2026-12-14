<script setup lang="ts">
// Вкладка «Сервер» в настройках, вынесена из app.vue в 0.9.7.
// Данные загружает app.vue (refreshSystem при открытии настроек).
import type { SystemInfo } from '~/utils/system'
defineProps<{ info: SystemInfo | null; busy: boolean; error: string }>()
const emit = defineEmits<{ refresh: [] }>()
</script>

<template>
  <section id="settings-panel-server" role="tabpanel" class="system-info" aria-labelledby="system-title" :aria-busy="busy">
    <div class="system-heading">
      <h3 id="system-title">Сервер</h3>
      <button class="button connection-refresh" type="button" :disabled="busy" @click="emit('refresh')">
        {{ busy ? 'Обновляем…' : 'Обновить' }}
      </button>
    </div>
    <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
    <p v-else-if="!info" class="connection-copy" role="status">Получаем данные…</p>
    <template v-if="info">
      <p class="connection-copy">
        <strong>{{ info.hostname }}</strong> · работает {{ formatDuration(info.uptime) }}
      </p>

      <div v-for="disk in info.disks" :key="disk.path" class="meter-row">
        <div class="meter-label">
          <span>Диск <code>{{ disk.path }}</code></span>
          <span>{{ formatBytes(disk.used) }} из {{ formatBytes(disk.total) }} · свободно {{ formatBytes(disk.free) }}</span>
        </div>
        <div class="meter" :class="meterLevel(percent(disk.used, disk.used + disk.free))">
          <span :style="{ width: percent(disk.used, disk.used + disk.free) + '%' }"></span>
        </div>
      </div>

      <div class="meter-row">
        <div class="meter-label">
          <span>Память</span>
          <span>{{ formatBytes(info.memory.used) }} из {{ formatBytes(info.memory.total) }} · доступно {{ formatBytes(info.memory.available) }}</span>
        </div>
        <div class="meter" :class="meterLevel(percent(info.memory.used, info.memory.total))">
          <span :style="{ width: percent(info.memory.used, info.memory.total) + '%' }"></span>
        </div>
      </div>

      <div v-if="info.memory.swapTotal" class="meter-row">
        <div class="meter-label">
          <span>Подкачка</span>
          <span>{{ formatBytes(info.memory.swapUsed) }} из {{ formatBytes(info.memory.swapTotal) }}</span>
        </div>
        <div class="meter" :class="meterLevel(percent(info.memory.swapUsed, info.memory.swapTotal))">
          <span :style="{ width: percent(info.memory.swapUsed, info.memory.swapTotal) + '%' }"></span>
        </div>
      </div>

      <div class="meter-row">
        <div class="meter-label">
          <span>Процессор · {{ info.cpu.count }} ядер</span>
          <span title="Средняя нагрузка за 1, 5 и 15 минут">нагрузка {{ info.cpu.load.map(value => value.toFixed(2)).join(' / ') }}</span>
        </div>
        <div class="meter" :class="meterLevel(percent(info.cpu.load[0] ?? 0, info.cpu.count))">
          <span :style="{ width: percent(info.cpu.load[0] ?? 0, info.cpu.count) + '%' }"></span>
        </div>
      </div>

      <dl class="system-facts">
        <dt>Панель</dt>
        <dd>работает {{ formatDuration(info.app.uptime) }}, память {{ formatBytes(info.app.rss) }}, Node {{ info.app.node }}</dd>
        <dt>Права</dt>
        <dd :class="{ 'system-root': info.app.uid === 0 }">
          {{ info.app.uid === 0 ? 'root (полный доступ)' : info.app.uid === null ? 'неизвестно' : 'ограниченные (uid ' + info.app.uid + ')' }}
        </dd>
        <template v-if="typeof info.files === 'number'">
          <dt>Файлы чатов</dt>
          <dd>{{ formatBytes(info.files) }} (хранятся 30 дней)</dd>
        </template>
        <dt v-if="info.cpu.model">CPU</dt>
        <dd v-if="info.cpu.model">{{ info.cpu.model }}</dd>
      </dl>
    </template>
  </section>
</template>

<style scoped>
.connection-copy, .connection-error { margin: 0; color: var(--muted); font-size: .85rem; line-height: 1.5; }
.connection-error { color: var(--danger-ink); }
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
