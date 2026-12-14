import { renderMarkdown } from '~/utils/markdown'

// Типы ленты сообщений и действий Claude (перенесены из app.vue без изменений).
export type Attachment = {
  id: string
  name: string
  mime: string
  size: number
  kind: 'image' | 'pdf' | 'text' | 'other'
  direction?: 'in' | 'out'
}

export type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string | number
  attachments?: Attachment[]
}

export type ToolStep = { tool: string; detail: string }
export type DiagnosticApproval = { id: string; action: string; title?: string; description: string; canTrust?: boolean; canAlways?: boolean }
export type ApprovalScope = 'once' | 'turn' | 'always'
export type PendingApproval = DiagnosticApproval & { busy: boolean; error: string }
export type ProjectRun = { chatId: string; steps: ToolStep[]; approvals: PendingApproval[] }

/** Идущий ответ в том виде, в каком его показывает лента. */
export type OutgoingView = { content: string; answer: string; files: Attachment[]; shared: Attachment[]; stage?: string }

const markdownCache = new Map<string, string>()
export function markdown(text: string): string {
  // Кэш, чтобы длинная история не перерисовывалась на каждый символ потока.
  let html = markdownCache.get(text)
  if (html === undefined) {
    html = renderMarkdown(text)
    if (markdownCache.size > 400) markdownCache.clear()
    markdownCache.set(text, html)
  }
  return html
}

export const projectToolLabels: Partial<Record<string, string>> = {
  Read: 'Чтение файла',
  Glob: 'Поиск файлов',
  Grep: 'Поиск по тексту',
  Edit: 'Правка черновика',
  Write: 'Запись в черновик',
  Diagnostics: 'Диагностика',
  Shell: 'Команда',
  ShareFile: 'Отдача файла',
  PanelUpdate: 'Обновление панели',
  RequestFolder: 'Запрос доступа к папке',
  FolderList: 'Содержимое папки',
  FolderRead: 'Чтение файла',
  FolderContactSheet: 'Превью-сетка картинок',
  FolderWrite: 'Запись файла',
  FolderEdit: 'Правка файла',
  FolderMove: 'Перенос файла',
  FolderDelete: 'Удаление',
  Skill: 'Навык',
  Connector: 'Коннектор',
  WebFetch: 'Страница в интернете',
  WebSearch: 'Поиск в интернете',
}
const diagnosticLabels: Partial<Record<string, string>> = {
  services: 'Проверить состояние служб',
  disk: 'Проверить место на диске',
  shell: 'Выполнить команду на сервере',
}
export function approvalTitle(approval: DiagnosticApproval) {
  return approval.title || diagnosticLabels[approval.action] || 'Подтверждение действия'
}
