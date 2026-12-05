import { cleanupAttachments, ensureCleanupTimer } from '../utils/attachments'

// Очистка старых файлов: при запуске панели и далее по таймеру, даже если никто ничего не загружает.
export default defineNitroPlugin(() => {
  ensureCleanupTimer()
  setTimeout(cleanupAttachments, 10_000).unref()
})
