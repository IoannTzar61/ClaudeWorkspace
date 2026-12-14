// Учётки и права: типы и подписи режимов (из app.vue, 0.9.7).
export type AccessMode = 'chat' | 'read' | 'edit' | 'server' | 'auto' | 'auto-full'
export type AccessModel = 'opus' | 'sonnet' | 'haiku'
export type Permissions = {
  modes: AccessMode[]
  models: AccessModel[]
  maxEffort: 'low' | 'medium' | 'high'
  dailyLimit: number
  usage: boolean
  server: boolean
  update: boolean
}
export type WorkspaceUser = {
  id: string
  username: string
  displayName: string
  role: 'admin' | 'user'
  permissions: Permissions
  disabled: boolean
  createdAt: string
  lastLoginAt: string | null
  primary: boolean
  answersToday?: number
}

export const modeLabels: Record<AccessMode, string> = {
  chat: 'Обычный чат',
  read: 'Читать проект',
  edit: 'Править черновик',
  server: 'Сервер (команды)',
  auto: 'AUTO (осторожный)',
  'auto-full': 'AUTO (полный, root)',
}
