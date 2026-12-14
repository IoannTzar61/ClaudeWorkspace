// Типы подключения к Claude (вынесено из app.vue в 0.9.7).
// Используются app.vue (статус в шапке) и components/ConnectionSettings.vue.

export type AssistantStatus = {
  mode: 'claude' | 'demo' | 'subscription'
  ready: boolean
  defaultModel?: string | null
  /** Хост совместимого сервиса, если запросы идут не в api.anthropic.com. */
  provider?: string | null
}

export type ProviderAuth = 'bearer' | 'x-api-key'
export type ProviderConfig = {
  baseUrl: string; auth: ProviderAuth; model?: string
  opusModel?: string; sonnetModel?: string; haikuModel?: string; subagentModel?: string; compat?: boolean
}

export type ConnectionMode = Exclude<AssistantStatus['mode'], 'demo'>
export type ConnectionStatus = AssistantStatus & {
  apiKeyConfigured: boolean
  subscriptionReady: boolean
  provider: ProviderConfig | null
}

export type TerminalEvent =
  | { type: 'start'; id: string }
  | { type: 'output'; text: string }
  | { type: 'exit'; ok: boolean }
