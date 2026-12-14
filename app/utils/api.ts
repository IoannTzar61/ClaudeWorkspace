// Запросы к API панели и понятные тексты ошибок (вынесено из app.vue в 0.9.7).
// Nuxt подключает экспорт из app/utils автоматически: в компонентах импорт не нужен.

export class RequestError extends Error {
  /** Понятное пояснение сервера на русском, если он его прислал. */
  constructor(readonly status: number, readonly detail = '') {
    super('Request failed')
  }
}

export async function failedRequest(response: Response): Promise<RequestError> {
  let detail = ''
  try {
    const body = await response.json() as { message?: unknown }
    // Сообщения для людей сервер пишет по-русски; служебные английские не показываем.
    if (typeof body.message === 'string' && /[а-яё]/i.test(body.message)) detail = body.message.slice(0, 300)
  } catch { /* тело не JSON */ }
  return new RequestError(response.status, detail)
}

export function errorText(caught: unknown, fallback: string) {
  if (caught instanceof RequestError) {
    // Сервер объяснил причину сам (нет прав, исчерпан лимит, неверный пароль…) — показываем её.
    if (caught.detail) return caught.detail
    if (caught.status === 429) return 'Слишком много попыток. Подождите минуту и попробуйте снова.'
    if (caught.status === 401) return 'Вход не подтверждён. Проверьте пароль или войдите снова.'
    if (caught.status === 403) return 'Это действие недоступно для вашей учётной записи.'
    if (caught.status === 404) return 'Не найдено: возможно, это уже удалили. Обновите страницу.'
    if (caught.status === 409) return 'Ответ для этого чата уже готовится. Обновите чат через минуту.'
    if (caught.status === 413) return 'Слишком большой объём данных.'
    if (caught.status === 400) return 'Сервер не принял данные. Проверьте введённое и попробуйте ещё раз.'
    if (caught.status === 502 || caught.status === 504) return 'Панель перезапускается или не отвечает. Подождите полминуты и повторите.'
    if (caught.status === 503) return 'Claude пока недоступен. Попробуйте немного позже.'
    if (caught.status >= 500) return 'Внутренняя ошибка панели. Повторите; если не пройдёт — попросите Claude посмотреть журнал службы.'
  } else if (caught instanceof TypeError) {
    return 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз — набранный текст сохранён.'
  }
  return fallback
}

export async function request<T>(url: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET', data?: object) {
  const response = await fetch(url, {
    method,
    headers: method !== 'GET' ? { 'Content-Type': 'application/json' } : undefined,
    body: method !== 'GET' ? JSON.stringify(data ?? {}) : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw await failedRequest(response)
  return await response.json() as T
}
