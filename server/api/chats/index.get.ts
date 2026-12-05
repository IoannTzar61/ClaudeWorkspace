import { defineEventHandler } from 'h3'
import { requireUser } from '../../utils/auth'
import { currentServerLock, runStates } from '../../utils/active-runs'
import { listChats, listGroups } from '../../utils/chats'

export default defineEventHandler((event) => {
  const { user } = requireUser(event)
  // Кто сейчас держит монопольный доступ к серверу. Чужой чат не раскрываем — только факт занятости.
  const lock = user.primary ? currentServerLock() : null
  const runs = runStates(user.id)
  return {
    chats: listChats(user.id),
    groups: listGroups(user.id),
    running: runs.map(run => run.chatId),
    runs,
    serverLock: lock ? { chatId: lock.userId === user.id ? lock.chatId : null, mode: lock.mode, since: lock.since } : null,
  }
})
