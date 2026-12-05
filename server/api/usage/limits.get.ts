import { defineEventHandler, getQuery } from 'h3'
import { requirePermission } from '../../utils/auth'
import { planUsageFetcher } from '../../utils/assistant'
import { planLimits } from '../../utils/usage'

/** Лимиты подписки для индикатора в шапке. Кэш — минута, ?fresh=1 — обновить сразу. */
export default defineEventHandler(async (event) => {
  requirePermission(event, 'usage')
  const fresh = getQuery(event).fresh === '1'
  return planLimits(await planUsageFetcher(), fresh)
})
