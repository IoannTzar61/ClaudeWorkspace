// Вложения к сообщению: список по чатам, загрузка, уменьшение картинок, вставка, перетаскивание
// (вынесено из app.vue в 0.9.7, шаг 1.2e). Облако (pickCloudEntry) остаётся в app.vue и берёт отсюда
// pendingList, nextPendingKey и uploadLimit. С 0.9.7 файл уходит через XMLHttpRequest: у файла видны
// процент, объём и оставшееся время, а крестик обрывает загрузку сразу.
import { computed, reactive, ref } from 'vue'
import { RequestError, request } from '~/utils/api'
import { formatBytes } from '~/utils/system'
import type { PendingFile, ServerFileSource } from '~/utils/composer'
import type { Attachment } from '~/utils/messages'

type Value<T> = { value: T }
type Get<T> = { readonly value: T }

/** Что берётся из app.vue. Имена совпадают с именами в app.vue. */
export type UploadsContext = {
  activeId: Get<string>
  outgoing: Get<unknown>
  error: Value<string>
  expireSession: (caught: unknown) => boolean
}

export function useUploads(ctx: UploadsContext) {
  const { activeId, outgoing, error, expireSession } = ctx

  const pendingByChat = reactive(new Map<string, PendingFile[]>())
  const pendingFiles = computed(() => pendingByChat.get(activeId.value) ?? [])
  const readyFiles = computed(() => pendingFiles.value.filter(file => file.status === 'ready' && file.attachment))
  const uploading = computed(() => pendingFiles.value.some(file => file.status === 'uploading'))
  const fileDropActive = ref(false)
  const uploadLimit = 2 * 1024 * 1024 * 1024
  const filesPerMessage = 10
  let pendingKey = 0
  const nextPendingKey = () => 'f' + ++pendingKey

  function pendingList(chatId: string) {
    let list = pendingByChat.get(chatId)
    if (!list) {
      list = []
      pendingByChat.set(chatId, list)
    }
    return pendingByChat.get(chatId)!
  }

  function releasePreview(file: PendingFile) {
    if (file.preview) URL.revokeObjectURL(file.preview)
    file.preview = ''
  }

  /** Большие картинки уменьшаем в браузере: модели хватает 2400 px, а загрузка быстрее. */
  async function prepareImage(file: File): Promise<Blob> {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') return file
    try {
      const bitmap = await createImageBitmap(file)
      const longest = Math.max(bitmap.width, bitmap.height)
      if (longest <= 2400 && file.size <= 3_500_000) {
        bitmap.close()
        return file
      }
      const scale = Math.min(1, 2400 / longest)
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(bitmap.width * scale)
      canvas.height = Math.round(bitmap.height * scale)
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      bitmap.close()
      const encode = (type: string, quality?: number) => new Promise<Blob | null>(done => canvas.toBlob(done, type, quality))
      let blob = file.type === 'image/png' ? await encode('image/png') : null
      if (!blob || blob.size > 3_500_000) blob = await encode('image/jpeg', 0.88)
      return blob && blob.size < file.size ? blob : file
    } catch {
      return file
    }
  }

  function blobName(name: string, blob: Blob) {
    if (blob.type === 'image/jpeg' && !/\.jpe?g$/i.test(name)) return name.replace(/\.[^.]+$/, '') + '.jpg'
    return name
  }

  // Идущие отправки по ключу файла (вне reactive): крестик и выход из учётки обрывают их сразу.
  const transfers = new Map<string, XMLHttpRequest>()
  // Сторож отправки: ни одного нового байта за 60 с — загрузка зависла. После отправки сервер
  // только дописывает файл на диск, поэтому на ответ даём 3 минуты.
  const stallLimit = 60_000
  const saveLimit = 180_000
  const stillPending = (chatId: string, entry: PendingFile) => Boolean(pendingByChat.get(chatId)?.includes(entry))

  /** Ошибка из ответа XHR — так же, как failedRequest для fetch: русское пояснение сервера, если есть. */
  function xhrError(xhr: XMLHttpRequest) {
    let detail = ''
    try {
      const body = JSON.parse(xhr.responseText) as { message?: unknown }
      if (typeof body.message === 'string' && /[а-яё]/i.test(body.message)) detail = body.message.slice(0, 300)
    } catch { /* тело не JSON */ }
    return new RequestError(xhr.status, detail)
  }

  /**
   * Отправка через XMLHttpRequest, а не fetch: только он сообщает, сколько байт ушло.
   * nginx для вложений не буферизует тело, поэтому процент — это то, что реально дошло до панели.
   */
  function sendBody(chatId: string, entry: PendingFile, name: string, body: Blob) {
    return new Promise<Attachment | null>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      transfers.set(entry.key, xhr)
      xhr.open('POST', '/api/chats/' + encodeURIComponent(chatId) + '/attachments')
      xhr.setRequestHeader('Content-Type', 'application/octet-stream')
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(name))
      let shown = 0
      // Сторож: если данные не уходят дольше stallLimit (или сервер слишком долго не отвечает после
      // отправки), обрываем сами и показываем «загрузка прервана», а не оставляем застывшую полоску.
      let lastActivity = Date.now()
      let stalled = false
      const watchdog = setInterval(() => {
        const limit = entry.phase === 'save' ? saveLimit : stallLimit
        if (Date.now() - lastActivity < limit) return
        stalled = true
        xhr.abort()
      }, 5_000)
      const finish = () => {
        clearInterval(watchdog)
        transfers.delete(entry.key)
      }
      xhr.upload.onprogress = (event) => {
        const now = Date.now()
        if (event.loaded > (entry.sent ?? 0)) lastActivity = now
        // Не чаще 5 раз в секунду: интерфейсу этого хватает.
        if (now - shown < 200) return
        shown = now
        entry.sent = event.loaded
      }
      xhr.upload.onload = () => {
        lastActivity = Date.now()
        entry.sent = body.size
        entry.phase = 'save'
      }
      xhr.onload = () => {
        finish()
        if (xhr.status < 200 || xhr.status >= 300) return reject(xhrError(xhr))
        try {
          resolve((JSON.parse(xhr.responseText) as { attachment: Attachment }).attachment)
        } catch {
          reject(new RequestError(xhr.status))
        }
      }
      // Обрыв связи — как TypeError у fetch.
      xhr.onerror = () => {
        finish()
        reject(new TypeError('Network error'))
      }
      // Отменили сами (крестик, выход) — это не ошибка. Оборвал сторож — ошибка «загрузка прервана».
      xhr.onabort = () => {
        finish()
        if (stalled) reject(new RequestError(408))
        else resolve(null)
      }
      xhr.send(body)
    })
  }

  async function uploadPending(chatId: string, entry: PendingFile, file: File) {
    try {
      if (/^image\/(png|jpeg|webp)$/.test(file.type)) entry.phase = 'prepare'
      const body = await prepareImage(file)
      // Файл могли убрать, пока картинка сжималась.
      if (!stillPending(chatId, entry)) return
      if (body.size > uploadLimit) throw new RequestError(413)
      const name = blobName(file.name, body)
      entry.name = name
      entry.size = body.size
      entry.sent = 0
      entry.startedAt = Date.now()
      entry.phase = 'send'
      const attachment = await sendBody(chatId, entry, name, body)
      if (!attachment) return
      // Файл могли убрать, когда он уже дошёл до сервера.
      if (!stillPending(chatId, entry)) {
        void fetch('/api/attachments/' + encodeURIComponent(attachment.id), { method: 'DELETE', credentials: 'same-origin' })
        return
      }
      entry.attachment = attachment
      entry.status = 'ready'
    } catch (caught) {
      if (expireSession(caught)) return
      entry.status = 'error'
      const status = caught instanceof RequestError ? caught.status : 0
      entry.error = status === 413 ? 'больше 2 ГБ'
        : status === 429 ? 'слишком много файлов'
          // 408 — истекло время запроса (или сработал сторож), 502/504 — nginx потерял связь с панелью.
          : status === 408 || status === 502 || status === 504 ? 'прервана — добавьте снова'
            : caught instanceof TypeError ? 'обрыв связи — добавьте снова'
              : 'не загрузился'
    } finally {
      entry.phase = undefined
    }
  }

  /**
   * v0.9.7: приложить файл, который уже есть на сервере (окно «Файл с сервера»). Браузер ничего не отправляет,
   * сервер сам делает вложение: прошлое — ссылкой (мгновенно), из папки — копией (2 ГБ — несколько секунд).
   * Вернуть текст — окно покажет его ошибкой и останется открытым.
   */
  async function attachServerFile(source: ServerFileSource, name: string, size: number): Promise<string | undefined> {
    const chatId = activeId.value
    if (!chatId || outgoing.value) return 'Дождитесь окончания ответа.'
    const list = pendingList(chatId)
    if (list.length >= filesPerMessage) return 'К одному сообщению можно приложить до 10 файлов.'
    if (size > uploadLimit) return 'Файл больше 2 ГБ: его нельзя приложить.'
    list.push({ key: nextPendingKey(), name, size, preview: '', status: 'uploading', error: '', phase: 'copy' })
    const entry = list[list.length - 1]!
    try {
      const { attachment } = await request<{ attachment: Attachment }>(
        '/api/chats/' + encodeURIComponent(chatId) + '/attach-existing', 'POST', source)
      if (!stillPending(chatId, entry)) {
        void fetch('/api/attachments/' + encodeURIComponent(attachment.id), { method: 'DELETE', credentials: 'same-origin' })
        return
      }
      entry.name = attachment.name
      entry.size = attachment.size
      entry.attachment = attachment
      entry.status = 'ready'
    } catch (caught) {
      if (expireSession(caught)) return
      entry.status = 'error'
      const status = caught instanceof RequestError ? caught.status : 0
      // 413 бывает и от квоты учётки (20 ГБ на все её файлы) — тогда это не «больше 2 ГБ».
      const quota = caught instanceof RequestError && caught.detail.includes('20 ГБ')
      entry.error = quota ? 'нет места под ваши файлы (20 ГБ)'
        : status === 413 ? 'больше 2 ГБ'
        : status === 429 ? 'слишком много файлов'
          : status === 404 || status === 410 ? 'файла уже нет на сервере'
            : status === 507 ? 'мало места на сервере'
              : caught instanceof TypeError ? 'обрыв связи — добавьте снова'
                : 'не удалось приложить'
    } finally {
      entry.phase = undefined
    }
  }

  /** Оборвать все идущие отправки (выход из учётки, конец сессии). */
  function abortUploads() {
    for (const xhr of [...transfers.values()]) xhr.abort()
    transfers.clear()
  }

  function addFiles(files: Iterable<File>) {
    const chatId = activeId.value
    if (!chatId || outgoing.value) return
    const list = pendingList(chatId)
    for (const file of files) {
      if (list.length >= filesPerMessage) {
        error.value = 'К одному сообщению можно приложить до 10 файлов.'
        break
      }
      list.push({
        key: nextPendingKey(),
        name: file.name || 'file',
        size: file.size,
        preview: file.type.startsWith('image/') && file.size < 30_000_000 ? URL.createObjectURL(file) : '',
        status: 'uploading',
        error: '',
      })
      // Берём реактивную копию, чтобы интерфейс видел смену статуса.
      const entry = list[list.length - 1]!
      if (file.size > uploadLimit && !file.type.startsWith('image/')) {
        entry.status = 'error'
        entry.error = 'больше 2 ГБ'
        continue
      }
      void uploadPending(chatId, entry, file)
    }
  }

  function removePending(entry: PendingFile) {
    const chatId = activeId.value
    const list = pendingByChat.get(chatId)
    if (!list) return
    const index = list.indexOf(entry)
    if (index >= 0) list.splice(index, 1)
    // Ещё грузится — обрываем сразу, а не докачиваем, чтобы потом удалить. Недокачанное сервер удалит сам.
    transfers.get(entry.key)?.abort()
    releasePreview(entry)
    if (entry.attachment) {
      void fetch('/api/attachments/' + encodeURIComponent(entry.attachment.id), { method: 'DELETE', credentials: 'same-origin' })
    }
  }

  function onFilePick(event: Event) {
    const input = event.target as HTMLInputElement
    if (input.files?.length) addFiles(Array.from(input.files))
    input.value = ''
  }

  /** Ctrl+V со скриншотом или файлом из буфера обмена. */
  function onComposerPaste(event: ClipboardEvent) {
    const files = Array.from(event.clipboardData?.files ?? [])
    if (!files.length) return
    event.preventDefault()
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '-')
    addFiles(files.map((file, index) => {
      // Скриншоты из буфера приходят с именем image.png — даём понятное.
      if (!/^image\.(png|jpe?g|gif|webp)$/i.test(file.name)) return file
      const ext = file.name.split('.').pop()
      return new File([file], `скриншот-${stamp}${index ? '-' + index : ''}.${ext}`, { type: file.type })
    }))
  }

  function hasDraggedFiles(event: DragEvent) {
    return Boolean(event.dataTransfer?.types.includes('Files'))
  }

  function onFileDragOver(event: DragEvent) {
    if (!hasDraggedFiles(event) || !activeId.value) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = outgoing.value ? 'none' : 'copy'
    fileDropActive.value = true
  }

  function onFileDragLeave(event: DragEvent) {
    const pane = event.currentTarget as HTMLElement
    if (!pane.contains(event.relatedTarget as Node | null)) fileDropActive.value = false
  }

  function onFileDrop(event: DragEvent) {
    if (!hasDraggedFiles(event)) return
    event.preventDefault()
    fileDropActive.value = false
    if (event.dataTransfer?.files.length) addFiles(Array.from(event.dataTransfer.files))
  }

  /** Процент отправки или null, если его не узнать (сжатие, файл из облака) — тогда полоска «бегущая». */
  function pendingPercent(file: PendingFile): number | null {
    if (file.status !== 'uploading') return null
    if (file.phase === 'save') return 100
    if (file.phase !== 'send' || !file.size) return null
    return Math.min(100, Math.floor((file.sent ?? 0) / file.size * 100))
  }

  /** «120 из 320 МБ»: единицу пишем один раз, если она одна и та же. */
  function sentOfSize(sent: number, size: number) {
    const total = formatBytes(size)
    const done = formatBytes(sent)
    const unit = total.slice(total.lastIndexOf(' '))
    return (done.endsWith(unit) ? done.slice(0, -unit.length) : done) + ' из ' + total
  }

  /** Сколько осталось, по средней скорости. Первые 3 секунды не показываем: скорость ещё скачет. */
  function timeLeft(file: PendingFile) {
    const elapsed = (Date.now() - (file.startedAt ?? Date.now())) / 1000
    const sent = file.sent ?? 0
    if (elapsed < 3 || sent <= 0 || sent >= file.size) return ''
    const left = (file.size - sent) / (sent / elapsed)
    if (left < 60) return '~' + Math.max(5, Math.ceil(left / 5) * 5) + ' с'
    if (left < 3600) return '~' + Math.round(left / 60) + ' мин'
    return '~' + (left / 3600).toFixed(1).replace('.', ',') + ' ч'
  }

  function pendingLabel(file: PendingFile) {
    if (file.status === 'uploading') {
      if (file.phase === 'prepare') return 'сжатие…'
      if (file.phase === 'save') return 'сохраняется на сервере…'
      if (file.phase === 'copy') return 'берём с сервера…'
      if (file.phase === 'send') {
        const left = timeLeft(file)
        return pendingPercent(file) + '% · ' + sentOfSize(file.sent ?? 0, file.size) + (left ? ' · ' + left : '')
      }
      return 'загрузка…'
    }
    if (file.status === 'error') return file.error
    return formatBytes(file.size)
  }

  /** Подсказка под полем, пока файлы грузятся: общий процент по всем файлам с известным размером. */
  const uploadNote = computed(() => {
    const sending = pendingFiles.value.filter(file => file.status === 'uploading' && (file.phase === 'send' || file.phase === 'save'))
    const total = sending.reduce((sum, file) => sum + file.size, 0)
    const done = sending.reduce((sum, file) => sum + (file.phase === 'save' ? file.size : Math.min(file.sent ?? 0, file.size)), 0)
    const percent = total ? ' ' + Math.floor(done / total * 100) + '%.' : ''
    return 'Загружаем файлы…' + percent + ' Отправить можно, когда загрузка закончится.'
  })

  return {
    pendingByChat, pendingFiles, readyFiles, uploading, fileDropActive, uploadLimit, filesPerMessage, nextPendingKey,
    pendingList, releasePreview, removePending, onFilePick, onComposerPaste, onFileDragOver, onFileDragLeave,
    onFileDrop, pendingLabel, pendingPercent, uploadNote, abortUploads, attachServerFile,
  }
}
