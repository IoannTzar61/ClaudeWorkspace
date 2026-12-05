import { defineEventHandler, getQuery } from 'h3'
import { listFolder, remoteAbout, requireCloudUser } from '../../utils/cloud'

// ?remote=<имя>&path=<папка>; ?about=1 — ещё и объём диска (заодно проверка связи).
export default defineEventHandler(async (event) => {
  requireCloudUser(event)
  const query = getQuery(event)
  const [folder, about] = await Promise.all([
    listFolder(query.remote, query.path ?? ''),
    query.about === '1' ? remoteAbout(query.remote).catch(() => null) : Promise.resolve(null),
  ])
  return { ...folder, about }
})
