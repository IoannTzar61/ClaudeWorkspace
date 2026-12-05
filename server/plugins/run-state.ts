import { writeState } from '../utils/active-runs'

// При запуске панели активных ответов нет: обнуляем файл состояния, который читает apply-draft.
// Иначе после перезапуска во время ответа там осталось бы старое число.
export default defineNitroPlugin(() => {
  writeState()
})
