<script setup lang="ts">
// Лента сообщений чата: история, идущий ответ, действия Claude и подтверждения.
// Только показывает: прокрутка (div.thread), копирование, подтверждения и облако — в app.vue.
import { approvalTitle, markdown, projectToolLabels, type ApprovalScope, type Attachment, type Message, type OutgoingView, type PendingApproval, type ProjectRun } from '~/utils/messages'

defineProps<{
  messages: Message[]
  outgoing: OutgoingView | null
  showUser: boolean
  run: ProjectRun | null
  cloud: boolean
  /** id сообщения, которое только что скопировали. */
  copied: string
}>()
const emit = defineEmits<{
  copy: [message: Message]
  approve: [approval: PendingApproval, allow: boolean, scope?: ApprovalScope]
  'cloud-save': [file: Attachment]
}>()
</script>

<template>
  <div class="message-stack">
    <article v-for="message in messages" :key="message.id" class="message" :class="{ 'message-user': message.role === 'user' }">
      <div class="message-heading">
        <span class="message-mark" aria-hidden="true">{{ message.role === 'user' ? 'В' : 'C' }}</span>
        <strong>{{ message.role === 'user' ? 'Вы' : 'Claude' }}</strong>
        <button
          v-if="message.role === 'assistant'"
          class="copy-message"
          type="button"
          @click="emit('copy', message)"
        >{{ copied === message.id ? 'Скопировано' : 'Скопировать' }}</button>
      </div>
      <div v-if="message.role === 'assistant'" class="message-content markdown" v-html="markdown(message.content)"></div>
      <div v-else-if="message.content" class="message-content">{{ message.content }}</div>
      <AttachmentList
        v-if="message.attachments?.length"
        :files="message.attachments"
        :cloud="cloud"
        @cloud-save="file => emit('cloud-save', file)"
      />
    </article>
    <article v-if="outgoing && showUser" class="message message-user">
      <div class="message-heading"><span class="message-mark" aria-hidden="true">В</span><strong>Вы</strong></div>
      <div v-if="outgoing.content" class="message-content">{{ outgoing.content }}</div>
      <AttachmentList v-if="outgoing.files.length" :files="outgoing.files" />
    </article>
    <section v-if="run && (run.steps.length || run.approvals.length)" class="project-activity" aria-label="Действия Claude">
      <h2>Действия Claude</h2>
      <details v-if="run.steps.length > 1" class="project-steps-history">
        <summary>Предыдущие действия ({{ run.steps.length - 1 }})</summary>
        <ol class="project-steps">
          <li v-for="(step, index) in run.steps.slice(0, -1)" :key="index">
            <strong>{{ projectToolLabels[step.tool] || step.tool }}</strong>
            <code v-if="step.detail">{{ step.detail }}</code>
          </li>
        </ol>
      </details>
      <ol v-if="run.steps.length" class="project-steps project-steps-last" :start="run.steps.length">
        <li v-for="step in run.steps.slice(-1)" :key="run.steps.length">
          <strong>{{ projectToolLabels[step.tool] || step.tool }}</strong>
          <code v-if="step.detail">{{ step.detail }}</code>
        </li>
      </ol>
      <div v-for="approval in run.approvals" :key="approval.id" class="project-approval" role="group" :aria-label="approvalTitle(approval)">
        <strong>{{ approvalTitle(approval) }}</strong>
        <pre v-if="approval.action === 'shell' || approval.action === 'connector'" class="project-approval-command"><code>{{ approval.description }}</code></pre>
        <p v-else :style="approval.action === 'folder' ? { whiteSpace: 'pre-line' } : undefined">{{ approval.description }}</p>
        <p v-if="approval.error" class="project-approval-error" role="alert">{{ approval.error }}</p>
        <div class="project-approval-actions">
          <button class="button connection-refresh" type="button" :disabled="approval.busy" @click="emit('approve', approval, false)">Отклонить</button>
          <button class="button primary" type="button" :disabled="approval.busy" @click="emit('approve', approval, true)">{{ approval.canAlways ? 'Разрешить один раз' : 'Разрешить' }}</button>
          <button v-if="approval.canTrust" class="button project-approval-trust" type="button" :disabled="approval.busy" title="Остальные команды этого ответа выполнятся без вопросов" @click="emit('approve', approval, true, 'turn')">Разрешить всё до конца ответа</button>
          <button v-if="approval.canAlways" class="button project-approval-trust" type="button" :disabled="approval.busy" title="Этот инструмент коннектора больше не будет спрашивать подтверждение. Сбросить: /connectors reset" @click="emit('approve', approval, true, 'always')">Разрешать всегда</button>
        </div>
      </div>
    </section>
    <article v-if="outgoing" class="message">
      <div class="message-heading"><span class="message-mark" aria-hidden="true">C</span><strong>Claude</strong></div>
      <div v-if="outgoing.answer" class="message-content markdown" v-html="markdown(outgoing.answer)"></div>
      <p v-else class="reply-progress" role="status">
        <span class="loading-symbol" aria-hidden="true"></span>
        {{ run?.approvals.length ? 'Ожидает подтверждения' : outgoing.stage || 'Готовит ответ…' }}
      </p>
      <AttachmentList v-if="outgoing.shared.length" :files="outgoing.shared" />
    </article>
  </div>
</template>

<style scoped>
.project-activity {
  padding: 11px 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: .86rem;
}
.project-activity h2 { margin: 0 0 6px; font-size: .88rem; font-weight: 650; }
.project-steps { margin: 0; padding-left: 1.15rem; line-height: 1.6; }
.project-steps code { margin-left: .5em; color: var(--muted); overflow-wrap: anywhere; }
.project-approval { padding: 10px; margin-top: 8px; border: 1px solid var(--line-strong); border-radius: 7px; background: var(--panel); }
.project-approval p { margin: 4px 0 8px; line-height: 1.5; overflow-wrap: anywhere; }
.project-approval-error { color: var(--danger-ink); }
.project-approval-command { margin: 6px 0 8px; padding: 8px 10px; max-height: 260px; overflow: auto; border-radius: 6px; background: var(--code-bg); color: var(--code-ink); font: .82rem/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.project-approval-actions { display: flex; flex-wrap: wrap; gap: 7px; }
.project-approval-trust { border-color: var(--warn-line); color: var(--warn-ink); }
.project-steps-history { margin: 0 0 2px; }
.project-steps-history summary { cursor: pointer; color: var(--muted); font-size: .82rem; user-select: none; }
.project-steps-history[open] summary { margin-bottom: 4px; }
.project-steps-history .project-steps { max-height: 320px; overflow: auto; }
.connection-refresh { border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
.connection-refresh:hover:not(:disabled), .connection-close:hover:not(:disabled) { background: var(--soft); }
.settings-dialog .button { min-height: 34px; padding: 5px 12px; border-radius: 8px; font-size: .86rem; }
</style>
