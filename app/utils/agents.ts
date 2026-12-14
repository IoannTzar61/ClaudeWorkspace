// Типы агентов и выбора модели/глубины. Вынесены из app.vue в 0.9.7 (шаг 1.2e).
import type { AccessMode } from '~/utils/access'

export type ModelChoice = '' | 'opus' | 'sonnet' | 'haiku' | `m:${string}`
export type EffortChoice = 'low' | 'medium' | 'high'
export type Agent = {
  id: string; name: string; icon: string; description: string; instructions: string
  mode: AccessMode; model: ModelChoice; effort: EffortChoice; mainChatId: string | null; createdAt: string; updatedAt: string
}
export type AgentForm = Pick<Agent, 'name' | 'icon' | 'description' | 'instructions' | 'mode' | 'model' | 'effort'>
export type ChoiceOption<T> = { value: T; label: string }

export const agentIcons = ['🤖', '🛠️', '🧩', '🔎', '📊', '✍️', '📚', '🧪', '🌐', '🗂️', '💡', '🎓', '🧮', '🔐', '🐞', '🗣️']

export function emptyAgentForm(): AgentForm {
  return { name: '', icon: '🤖', description: '', instructions: '', mode: 'chat', model: 'sonnet', effort: 'low' }
}
