import { defineEventHandler } from 'h3'
import { requireCloudUser } from '../../../utils/cloud'
import { oauthStatus } from '../../../utils/cloud-oauth'

export default defineEventHandler((event) => {
  requireCloudUser(event)
  return { job: oauthStatus() }
})
