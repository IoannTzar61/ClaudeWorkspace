<script setup lang="ts">
// Вкладка «Использование» в настройках, вынесена из app.vue в 0.9.7.
// Данные загружает app.vue: те же лимиты показывает индикатор в шапке.
import type { UsageReport } from '~/utils/usage'
const props = defineProps<{ report: UsageReport | null; busy: boolean; error: string }>()
const emit = defineEmits<{ refresh: [] }>()

const usagePeriods = computed(() => props.report ? [
  { label: 'Сегодня', value: props.report.periods.today },
  { label: '7 дней', value: props.report.periods.week },
  { label: '30 дней', value: props.report.periods.month },
  { label: 'Всего', value: props.report.periods.all },
] : [])

const usageDayMax = computed(() => Math.max(1, ...(props.report?.days.map(day => day.tokens) ?? [])))
</script>

<template>
  <section id="settings-panel-usage" role="tabpanel" class="system-info" aria-labelledby="usage-title" :aria-busy="busy">
    <div class="system-heading">
      <h3 id="usage-title">Использование</h3>
      <button class="button connection-refresh" type="button" :disabled="busy" @click="emit('refresh')">
        {{ busy ? 'Обновляем…' : 'Обновить' }}
      </button>
    </div>
    <p v-if="error" class="connection-error" role="alert">{{ error }}</p>
    <p v-else-if="!report" class="connection-copy" role="status">Получаем данные…</p>
    <template v-if="report">
      <template v-if="report.limits.available">
        <p class="connection-copy">
          Лимиты подписки{{ report.limits.plan ? ' ' + report.limits.plan.charAt(0).toUpperCase() + report.limits.plan.slice(1) : '' }}, данные Claude (как <code>/usage</code> в Claude Code).
        </p>
        <p v-if="report.limits.blockedUntil" class="connection-error" role="alert">
          Лимит исчерпан. Снова можно будет писать {{ formatReset(report.limits.blockedUntil) }}.
        </p>
        <div v-for="item in report.limits.windows" :key="item.key" class="meter-row">
          <div class="meter-label">
            <span>{{ item.label }} · <strong>{{ formatPercent(item.percent) }}</strong></span>
            <span v-if="item.resetsAt">сброс {{ formatReset(item.resetsAt) }}</span>
          </div>
          <div class="meter" :class="severityClass(item.severity)">
            <span :style="{ width: item.percent + '%' }"></span>
          </div>
        </div>
        <p v-if="report.limits.extra?.enabled" class="connection-copy">
          Доп. использование: {{ formatUsd((report.limits.extra.usedCents ?? 0) / 100) }}<template v-if="report.limits.extra.limitCents !== null"> из {{ formatUsd(report.limits.extra.limitCents / 100) }}</template> за месяц.
        </p>
      </template>
      <p v-else-if="report.mode === 'claude'" class="connection-copy">
        Подключение через API-ключ: у него нет процентных лимитов, как у подписки. Ниже расход, посчитанный панелью; баланс и лимиты запросов — в Anthropic Console.
      </p>
      <p v-else-if="report.mode !== 'demo'" class="connection-copy">Лимиты подписки сейчас недоступны.</p>
      <p v-if="report.limits.error" class="connection-copy">{{ report.limits.error }}</p>

      <h4 class="usage-subtitle">Расход через эту панель</h4>
      <div class="usage-table-wrap">
        <table class="usage-table">
          <thead><tr><th></th><th>Ответов</th><th title="Вход вместе с кэшем">Вход</th><th>Выход</th><th :title="report.mode === 'subscription' ? 'Сколько стоило бы по ценам API. По подписке отдельно не списывается' : 'Оценка стоимости по ценам API'">≈ Стоимость</th></tr></thead>
          <tbody>
            <tr v-for="row in usagePeriods" :key="row.label">
              <th>{{ row.label }}</th>
              <td>{{ row.value.turns }}</td>
              <td>{{ formatTokens(row.value.inputTokens + row.value.cacheReadTokens + row.value.cacheWriteTokens) }}</td>
              <td>{{ formatTokens(row.value.outputTokens) }}</td>
              <td>{{ formatUsd(row.value.costUsd) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="report.mode === 'subscription'" class="connection-copy">
        Стоимость — оценка по ценам API, по подписке она не списывается. Учёт начат с этой версии панели.
      </p>

      <template v-if="report.days.length">
        <h4 class="usage-subtitle">Токены по дням, 14 дней</h4>
        <div class="usage-days" role="img" :aria-label="'Расход токенов по дням за 14 дней'">
          <div v-for="day in report.days" :key="day.day" class="usage-day" :title="day.day + ': ' + formatTokens(day.tokens) + ' токенов, ≈ ' + formatUsd(day.costUsd)">
            <span :style="{ height: Math.max(3, Math.round(day.tokens / usageDayMax * 100)) + '%' }"></span>
            <small>{{ day.day.slice(8) }}</small>
          </div>
        </div>
      </template>

      <template v-if="report.models.length">
        <h4 class="usage-subtitle">По моделям, 30 дней</h4>
        <dl class="system-facts">
          <template v-for="row in report.models" :key="row.model">
            <dt><code>{{ row.model }}</code></dt>
            <dd>{{ row.turns }} отв. · {{ formatTokens(totalTokens(row)) }} ток. · ≈ {{ formatUsd(row.costUsd) }}</dd>
          </template>
        </dl>
      </template>

      <template v-if="report.chats.length">
        <h4 class="usage-subtitle">Самые затратные чаты, 30 дней</h4>
        <dl class="system-facts">
          <template v-for="row in report.chats" :key="row.id">
            <dt class="usage-chat-title">{{ row.title }}</dt>
            <dd>{{ row.turns }} отв. · {{ formatTokens(totalTokens(row)) }} ток. · ≈ {{ formatUsd(row.costUsd) }}</dd>
          </template>
        </dl>
      </template>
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
.settings-dialog .usage-table th, .settings-dialog .usage-table td { padding: 6px 8px; }
.settings-dialog .usage-table tbody th { font-weight: 600; }
@media (max-width: 560px) {
  .settings-dialog .connection-form, .settings-dialog .system-info { padding: 14px; }
}
</style>
