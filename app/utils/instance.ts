// Состояние экземпляра панели: ответ /api/instance (из app.vue, 0.9.7).
export type InstanceOperation = { kind: string; state: 'running' | 'ok' | 'error'; message: string; at: string }
export type InstanceStatus = {
  version: string
  manage: boolean
  /** Учётке можно проверять и ставить обновления (право «Обновлять панель»). */
  update?: boolean
  revision?: string | null
  origin?: string
  domain?: string | null
  repo?: string | null
  latest?: string | null
  updateAvailable?: boolean
  checkedAt?: string | null
  checkError?: string | null
  operation?: InstanceOperation | null
  tools?: boolean
}
