import { randomUUID } from 'node:crypto'
import { json, signed } from './access.mjs'

export const chunkSize = 3_500_000
const path = (key, index) => 'image-references/v1/' + key + '/' + index
const storage = async (store) => store ?? (await import('./job-store.mjs')).jobStore

// All paths originate here. The client gets a session-bound receipt, never a
// Blob URL or credential. A partial upload can be released even after cancel.
export async function stage(store, cfg, user, cursor, mime, total, data) {
  const { key, bytes } = cursor ?? { key: randomUUID(), bytes: 0 }
  const file = { key, mime, total }
  const offset = bytes + data.length
  const receipt = signed({ id: user.id, ...file, partial: offset < total }, cfg, 3600, 'remove')
  const disk = await storage(store)
  await disk.write(path(key, bytes / chunkSize), data, undefined, 1)
  return offset < total
    ? json({ receipt, next: signed({ id: user.id, ...file, bytes: offset }, cfg, 1200, 'stage') })
    : json({ receipt, upload_id: key })
}

export async function clearStaged(store, files) {
  const paths = files.flatMap((file) =>
    typeof file === 'string'
      ? []
      : Array.from({ length: Math.ceil(file.total / chunkSize) }, (_, i) => path(file.key, i)),
  )
  if (paths.length) await (await storage(store)).remove(paths)
}

// Verify every binding at submission and again on delivery. Only the signed
// receipt defines the path, size and MIME. A user cannot substitute a URL.
export function stagedBody(b, files) {
  const byKey = new Map(files.filter((f) => typeof f !== 'string').map((f) => [f.key, f]))
  const refs = b.images ?? b.input?.at(-1).content.slice(1) ?? []
  const layers = [b.mask, b.markup, b.tools?.[0]?.input_image_mask].filter(Boolean)
  const work = []
  let bytes = 0
  for (const ref of [...refs, ...layers]) {
    if (ref.upload_id === undefined) continue
    const file = byKey.get(ref.upload_id)
    if (!file || (layers.includes(ref) && file.mime !== 'image/png')) throw Error()
    if ((ref === b.mask || ref === b.tools?.[0]?.input_image_mask) && file.total >= 4_000_000) throw Error()
    byKey.delete(file.key)
    work.push({ ref, file })
    bytes += file.total
  }
  // Bound in-memory reconstruction. Larger sets retain the Files API path.
  if (byKey.size || bytes > 150_000_000) throw Error()
  if (!work.length) return JSON.stringify(b)

  // Defer reads until execution. Use multipart for local images and data URLs
  // for mixed or stored edits and Responses. Preserve the reference order.
  return async (store) => {
    const disk = await storage(store)
    const multipart = b.images && !b.store && work.length === refs.length + layers.length
    const form = multipart ? new FormData() : null
    for (const { ref, file } of work) {
      const chunks = []
      for (let offset = 0; offset < file.total; offset += chunkSize) {
        const item = await disk.read(path(file.key, offset / chunkSize))
        if (!item) throw Error('Missing reference')
        const data = Buffer.from(await new Response(item.stream).arrayBuffer())
        if (data.length !== Math.min(chunkSize, file.total - offset)) throw Error('Incomplete reference')
        chunks.push(data)
      }
      if (form) {
        const name = ref === b.mask ? 'mask' : ref === b.markup ? 'markup' : 'image[]'
        form.append(name, new Blob(chunks, { type: file.mime }), 'reference.' + file.mime.split('/')[1])
      } else {
        delete ref.upload_id
        ref.image_url = 'data:' + file.mime + ';base64,' + Buffer.concat(chunks).toString('base64')
      }
    }
    if (!form) return JSON.stringify(b)
    for (const [k, v] of Object.entries(b)) {
      if (['images', 'store', 'mask', 'markup'].includes(k)) continue
      if (k === 'svg') {
        form.append('svg[model]', v.model)
        if (v.reasoning) form.append('svg[reasoning][effort]', v.reasoning.effort)
      } else form.append(k, String(v))
    }
    return form
  }
}
