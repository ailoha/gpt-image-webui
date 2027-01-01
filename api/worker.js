import { handleCallback } from '@vercel/queue'
import { storageIssue } from '../server/activity.mjs'
import { consume } from '../server/jobs.mjs'
import { jobStore } from '../server/job-store.mjs'

const callback = handleCallback(
  async (message, metadata) => {
    if (metadata.topicName === 'image-jobs') await consume(message, process.env, jobStore)
  },
  {
    visibilityTimeoutSeconds: 330,
    retry(error, metadata) {
      // The queue acknowledges a scheduled retry with HTTP 200. Report only a
      // fixed category, never raw errors, messages, credentials or job IDs.
      console.warn('Background job retry [' + storageIssue(error) + ']')
      return { afterSeconds: Math.min(600, 5 * 2 ** Math.min(7, metadata.deliveryCount)) }
    },
  },
)

export default {
  async fetch(request) {
    if (request.method !== 'POST' || process.env.BACKGROUND_JOBS !== 'true')
      return new Response(null, { status: 404 })
    return callback(request)
  },
}
