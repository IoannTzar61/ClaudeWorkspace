import { defineEventHandler } from 'h3'
import { cloudStatus, requireCloudUser } from '../../utils/cloud'

export default defineEventHandler(async (event) => {
  requireCloudUser(event)
  return cloudStatus()
})
