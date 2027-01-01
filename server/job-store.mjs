import { del, get, head, put } from '@vercel/blob'
import { send } from '@vercel/queue'

// Only this adapter sees storage credentials. None of its URLs reach a client.
export const jobStore = {
  async read(path, { forUpdate = false } = {}) {
    // A compressed representation may carry a weak ETag. If-Match needs the
    // actual object version, even when the decoded JSON is identical.
    const latest = () =>
      get(path, {
        access: 'private',
        useCache: false,
        ...(forUpdate && { headers: { 'accept-encoding': 'identity' } }),
      })
    let response = await latest()
    if (response?.statusCode !== 200) return null
    let etag = response.blob.etag
    if (forUpdate && /^W\//i.test(etag)) {
      await response.stream.cancel()
      // Read the canonical version BEFORE fetching fresh contents. A concurrent
      // change after head() makes the subsequent conditional write fail safely.
      // Never pair a newer version with the previous response's stale contents.
      etag = (await head(path)).etag
      if (!etag || /^W\//i.test(etag)) throw Error('Missing version')
      response = await latest()
      if (response?.statusCode !== 200) throw Error('Missing version')
    }
    return { stream: response.stream, etag }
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
