import { handleCallback } from '@vercel/queue'
import { consume } from '../server/jobs.mjs'
import { jobStore } from '../server/job-store.mjs'

const callback = handleCallback(
  async (message, metadata) => {
    if (metadata.topicName === 'image-jobs') await consume(message, process.env, jobStore)
  },
  {
    visibilityTimeoutSeconds: 330,
    retry: (_, metadata) => ({ afterSeconds: Math.min(600, 5 * 2 ** Math.min(7, metadata.deliveryCount)) }),
  },
)

export default {
  async fetch(request) {
    if (request.method !== 'POST' || process.env.BACKGROUND_JOBS !== 'true')
      return new Response(null, { status: 404 })
    return callback(request)
  },
}
