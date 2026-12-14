import { Server } from 'node:http'

// Node (с 18) обрывает запрос, если он целиком не пришёл за requestTimeout — по умолчанию 5 минут.
// Для вложений до 2 ГБ этого мало: на канале ~3 Мбит/с загрузка обрывалась примерно на 120 МБ
// (в журнале — «H3Error: aborted»). Поднимаем предел до 3 часов: 2 ГБ при 3 Мбит/с — около 1,5 часа.
// Зависшие клиенты всё равно отсекаются: nginx рвёт загрузку, если данных нет 120 с (client_body_timeout),
// заголовки по-прежнему должны прийти за headersTimeout (60 с), а панель слушает только 127.0.0.1.
// Сам http.Server Nitro плагинам не отдаёт, поэтому берём его из сокета первого запроса.
// Node читает requestTimeout при каждой проверке соединений, так что значение действует и на этот запрос.
const uploadRequestTimeout = 3 * 60 * 60 * 1000

export default defineNitroPlugin((nitroApp) => {
  const tuned = new WeakSet<Server>()
  nitroApp.hooks.hook('request', (event) => {
    const server = (event.node?.req?.socket as { server?: unknown } | undefined)?.server
    if (!(server instanceof Server) || tuned.has(server)) return
    tuned.add(server)
    if (server.requestTimeout > 0 && server.requestTimeout < uploadRequestTimeout) server.requestTimeout = uploadRequestTimeout
  })
})
