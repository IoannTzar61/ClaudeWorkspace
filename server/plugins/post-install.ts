import { ensurePostInstall } from '../utils/instance'

// После обновления выполнить шаги установки новой версии, если их не выполнил прежний cw-update.
export default defineNitroPlugin(() => {
  setTimeout(() => { void ensurePostInstall() }, 15_000).unref()
})
