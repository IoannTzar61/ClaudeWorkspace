<script setup lang="ts">
// Вкладка «Оформление» (тема, размер текста, плотность), вынесена из app.vue в 0.9.7.
// Сохранение и применение темы живут в app.vue: тема применяется ещё до открытия настроек.
import { themeOptions, type Prefs } from '~/utils/prefs'
defineProps<{ prefs: Prefs; error: string }>()
const emit = defineEmits<{ update: [patch: Partial<Prefs>] }>()
</script>

<template>
  <section id="settings-panel-look" role="tabpanel" class="system-info" aria-labelledby="look-title">
    <h3 id="look-title">Цветовая тема</h3>
    <p class="connection-copy">Тема сохраняется для вашей учётной записи и применяется на всех устройствах.</p>
    <ul class="theme-grid">
      <li v-for="theme in themeOptions" :key="theme.key">
        <button
          type="button"
          class="theme-card"
          :class="{ 'theme-card-active': prefs.theme === theme.key }"
          :aria-pressed="prefs.theme === theme.key"
          :title="theme.note"
          @click="emit('update', { theme: theme.key })"
        >
          <span class="theme-swatch" aria-hidden="true">
            <span class="theme-swatch-side" :style="{ background: theme.swatch[0] }">
              <i :style="{ background: theme.swatch[4] }" />
              <i :style="{ background: theme.swatch[1], opacity: .5 }" />
              <i :style="{ background: theme.swatch[1], opacity: .5 }" />
            </span>
            <span class="theme-swatch-main" :style="{ background: theme.swatch[2] }">
              <i :style="{ background: theme.swatch[3], height: '14px', border: '1px solid #8883' }" />
              <i :style="{ background: theme.swatch[4], width: '40%', marginLeft: 'auto' }" />
            </span>
          </span>
          <strong>{{ theme.label }}</strong>
          <small>{{ theme.note }}</small>
        </button>
      </li>
    </ul>
    <h3>Текст и плотность</h3>
    <div class="look-options">
      <label>
        Размер текста
        <select class="chip-select" :value="prefs.fontSize" @change="emit('update', { fontSize: ($event.target as HTMLSelectElement).value as Prefs['fontSize'] })">
          <option value="small">Мелкий</option>
          <option value="normal">Обычный</option>
          <option value="large">Крупный</option>
        </select>
      </label>
      <label class="look-check">
        <input type="checkbox" :checked="prefs.compact" @change="emit('update', { compact: ($event.target as HTMLInputElement).checked })">
        Компактный вид: меньше отступов в чате и списке
      </label>
    </div>
    <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.connection-copy, .connection-error { margin: 0; color: var(--muted); font-size: .85rem; line-height: 1.5; }
.connection-error { color: var(--danger-ink); }
.settings-dialog .connection-form,
.settings-dialog .system-info { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 16px 20px 20px; border-top: 0; }
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
@media (max-width: 560px) {
  .settings-dialog .connection-form, .settings-dialog .system-info { padding: 14px; }
}
</style>
