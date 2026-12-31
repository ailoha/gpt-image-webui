import { bounded, fail, json, signed, unpack } from './access.mjs'

const chunkSize = 3_500_000
const valid = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id)
const result = async (response) => {
  if (!response.ok) throw Error()
  return response.json()
}

// OpenAI's Uploads API keeps large inputs off the app's disks. Opaque, session-bound
// receipts restrict follow-up operations to the specific uploads this function created.
export async function transfer(req, cfg, user, op, call) {
  const bad = () => fail('bad_input', 400)
  if (cfg.pub || !user.id) return fail('private_only', 403)
  try {
    if (op === 'release') {
      const tokens = JSON.parse((await bounded(req, 16384)).toString())
      if (!Array.isArray(tokens) || !tokens.length || tokens.length > 17) return bad()
      const items = removalIds(tokens, cfg, user)
      if (!items) return bad()
      for (const x of items) {
        const res = await call('files/' + x, undefined, 'DELETE')
        if (!res.ok && res.status !== 404) throw Error()
      }
      return json({ ok: true })
    }
    const mime = req.headers.get('content-type')
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) return bad()
    const data = await bounded(req, chunkSize)
    const total = Number(req.headers.get('x-image-bytes'))
    if (!Number.isSafeInteger(total) || total < 1 || total >= 50_000_000 || !data.length) return bad()
    const token = req.headers.get('x-image-part')
    let cursor
    if (token) {
      cursor = unpack(token, cfg, 'part')
      if (!cursor || cursor.id !== user.id || cursor.mime !== mime || cursor.total !== total) return bad()
    } else {
      const head = data.subarray(0, 16).toString('hex')
      if (
        !(mime === 'image/png'
          ? head.startsWith('89504e470d0a1a0a')
          : mime === 'image/jpeg'
            ? head.startsWith('ffd8ff')
            : /^52494646.{8}57454250/.test(head))
      )
        return bad()
      if (data.length !== Math.min(total, chunkSize)) return bad()
      const upload = await result(
        await call(
          'uploads',
          JSON.stringify({
            purpose: 'vision',
            filename: 'reference.' + mime.split('/')[1],
            bytes: total,
            mime_type: mime,
            expires_after: { anchor: 'created_at', seconds: 3600 },
          }),
        ),
      )
      if (!valid(upload.id)) throw Error()
      cursor = { id: user.id, upload: upload.id, total, mime, bytes: 0, parts: [] }
    }
    if (data.length !== Math.min(total - cursor.bytes, chunkSize)) return bad()
    const url = 'uploads/' + cursor.upload
    const form = new FormData()
    form.append('data', new Blob([data]), 'image-part')
    const part = await result(await call(url + '/parts', form))
    if (!valid(part.id)) throw Error()
    cursor.parts.push(part.id)
    cursor.bytes += data.length
    if (cursor.bytes < total) return json({ next: signed(cursor, cfg, 1200, 'part') })
    const done = await result(await call(url + '/complete', JSON.stringify({ part_ids: cursor.parts })))
    const file = done.file?.id
    if (!valid(file) || !file.startsWith('file-')) throw Error()
    return json({ file_id: file, receipt: signed({ id: user.id, file }, cfg, 3600, 'remove') })
  } catch {
    return fail('upload_failed', 502)
  }
}

export function removalIds(tokens, cfg, user) {
  if (!Array.isArray(tokens) || tokens.length > 17 || !user.id) return
  const items = tokens.map((v) => (typeof v === 'string' ? unpack(v, cfg, 'remove') : null))
  if (items.some((x) => !x || x.id !== user.id || !valid(x.file))) return
  return items.map((x) => x.file)
}
