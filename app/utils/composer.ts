import type { ComputedRef, Ref, WritableComputedRef } from 'vue'
import type { SlashSuggestion } from '~/composables/useSlash'
import type { EffortChoice, ModelChoice } from '~/utils/agents'
import type { AssistantStatus } from '~/utils/connection'
import type { Attachment } from '~/utils/messages'

// Файл, приложенный к ещё не отправленному сообщению.
export type PendingFile = {
  key: string
  name: string
  size: number
  preview: string
  status: 'uploading' | 'ready' | 'error'
  error: string
  attachment?: Attachment
  /**
   * Этап загрузки: сжатие картинки в браузере, отправка, сохранение на сервере, копия файла, который уже
   * на сервере (окно «Файл с сервера»). Нет — без процента (облако).
   */
  phase?: 'prepare' | 'send' | 'save' | 'copy'
  /** Сколько байт уже ушло на сервер и когда началась отправка (для процента и оставшегося времени). */
  sent?: number
  startedAt?: number
}

/** Окно «Файл с сервера»: прошлое вложение или файл из папки учётки (путь относительно неё). */
export type ServerFileSource = { attachmentId: string } | { path: string }

export type ProjectMode = 'read' | 'edit' | 'server' | 'auto' | 'auto-full'

export type CloudPurpose = { kind: 'attach' } | { kind: 'save'; attachmentId: string; name: string } | { kind: 'backup' }

type Option = { value: string; label: string }

/** Всё, что нужно полю ввода из app.vue. Ссылки (ref) общие: поле меняет те же данные, что и app.vue. */
export type ComposerContext = {
  commandNotice: Ref<string>
  slashSuggestions: ComputedRef<SlashSuggestion[]>
  slashIndex: Ref<number>
  pickSuggestion: (item: SlashSuggestion) => unknown
  sendMessage: () => unknown
  pendingFiles: ComputedRef<PendingFile[]>
  pendingLabel: (file: PendingFile) => string
  pendingPercent: (file: PendingFile) => number | null
  uploadNote: ComputedRef<string>
  outgoing: Ref<{ chatId: string; background?: boolean } | null>
  removePending: (file: PendingFile) => void
  composer: Ref<HTMLTextAreaElement | null>
  draft: Ref<string>
  messageLimit: number
  waitingApprovalChat: ComputedRef<string>
  onComposerKey: (event: KeyboardEvent) => void
  onComposerPaste: (event: ClipboardEvent) => void
  fileInput: Ref<HTMLInputElement | null>
  onFilePick: (event: Event) => void
  filesPerMessage: number
  cloudAllowed: ComputedRef<boolean>
  openCloud: (purpose: CloudPurpose) => unknown
  openServerFiles: () => unknown
  projectAvailable: ComputedRef<boolean>
  projectMode: WritableComputedRef<ProjectMode | ''>
  projectNote: ComputedRef<string>
  rememberChatSettings: () => unknown
  visibleModes: ComputedRef<Option[]>
  selectedModel: Ref<ModelChoice>
  modelHint: ComputedRef<string>
  visibleBaseModels: ComputedRef<Option[]>
  providerModelOptions: ComputedRef<Option[]>
  assistant: Ref<AssistantStatus | null>
  selectedEffort: Ref<EffortChoice>
  visibleEfforts: ComputedRef<Option[]>
  activeId: Ref<string>
  backgroundBusy: Ref<boolean>
  stopBusy: Ref<boolean>
  sendToBackground: () => unknown
  stopReply: () => unknown
  canSend: ComputedRef<boolean>
  selectChat: (id: string, focus?: boolean) => unknown
  uploading: ComputedRef<boolean>
  serverBusyNote: ComputedRef<string>
  dailyLimitNote: ComputedRef<string>
}
