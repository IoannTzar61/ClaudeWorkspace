import type { WorkspaceUser } from '~/utils/access'

export type Session = {
  authenticated: boolean
  ready: boolean
  /** Учёток ещё нет: ждём создания администратора по ссылке установщика. */
  setup?: boolean
  user?: WorkspaceUser
}
