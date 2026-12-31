import { del, get, put } from '@vercel/blob'
import { send } from '@vercel/queue'

// Only this adapter sees storage credentials. None of its URLs reach a client.
export const jobStore = {
  async read(path) {
    const response = await get(path, { access: 'private', useCache: false })
    if (response?.statusCode !== 200) return null
    return { stream: response.stream, etag: response.blob.etag }
  },
  async write(path, data, etag, ttlDays) {
    const blob = await put(path, data, {
      access: 'private',
      addRandomSuffix: false,
      contentType: 'application/octet-stream',
      cacheControlMaxAge: 60,
      ttlDays,
      ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
    })
    return blob.etag
  },
  remove: (path) => del(path),
  async publish(message, options) {
    await send('image-jobs', message, options)
  },
}
