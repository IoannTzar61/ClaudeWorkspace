import { defineEventHandler } from 'h3'
import { requirePermission } from '../../utils/auth'
import { planUsageFetcher } from '../../utils/assistant'
import { getConnectionSettings } from '../../utils/connection-settings'
import { planLimits, usageSummary } from '../../utils/usage'

/**
 * Всё для раздела «Использование»: лимиты тарифа и расход, посчитанный панелью.
 * Администратор видит расход всех учёток с разбивкой, остальные — только свой.
 */
export default defineEventHandler(async (event) => {
  const { user } = requirePermission(event, 'usage')
  const [limits, summary] = await Promise.all([
    planUsageFetcher().then(fetcher => planLimits(fetcher)),
    Promise.resolve().then(() => usageSummary(user.role === 'admin' ? null : user.id, user.id)),
  ])
  return { mode: getConnectionSettings().mode, limits, ...summary }
})
