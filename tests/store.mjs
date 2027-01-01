// Deterministic private storage adapter with single-writer creation and If-Match.
export function memoryStore() {
  const rows = new Map()
  const messages = []
  return {
    rows,
    messages,
    async read(path) {
      const row = rows.get(path)
      if (!row) return null
      return { etag: row.etag, stream: new Response(row.data).body }
    },
    async write(path, data, etag, days) {
      if (rows.get(path)?.etag !== etag) throw Error('Precondition')
      const next = crypto.randomUUID()
      rows.set(path, { data, days, etag: next })
      return next
    },
    async remove(path) {
      for (const item of Array.isArray(path) ? path : [path]) rows.delete(item)
    },
    async publish(message, options) {
      if (!messages.some((m) => m.options.idempotencyKey === options.idempotencyKey))
        messages.push({ message, options })
    },
  }
}
