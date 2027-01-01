import { bounded, fail, json, signed, unpack } from './access.mjs'
import { chunkSize, clearStaged, stage } from './staged.mjs'

const valid = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id)
// Expose the failing step and safe identifiers, never upstream error text.
async function uploadError(response, step) {
  const err = (await response.json().catch(() => null))?.error
  const id = response.headers.get('x-request-id')
  const param =
    typeof err?.param === 'string' &&
    /^(purpose|filename|mime_type|bytes|data|part_ids|expires_after(\.(seconds|anchor))?)$/.test(err?.param)
      ? err.param
      : undefined
  const status = response.status >= 400 ? response.status : 502
  console.warn('Reference upload failed [' + step + ' ' + status + ']')
  return json(
    { error: { code: 'upload_' + step, param } },
    status,
    /^req_[a-zA-Z0-9_-]{1,100}$/.test(id) && !/sk-/i.test(id) ? { 'x-request-id': id } : {},
  )
}

// Both storage paths use session-bound receipts. No user-supplied storage path
// or unverified provider ID can be used for reading or cleanup.
export async function transfer(req, cfg, user, op, call, store) {
  const bad = () => fail('bad_input', 400)
  if (cfg.pub || !user.id) return fail('private_only', 403)
  const local = op === 'stage'
  if (local && !cfg.background) return fail('background_unavailable', 503)
  try {
    if (op === 'release') {
      const tokens = JSON.parse((await bounded(req, 16384)).toString())
      if (!Array.isArray(tokens) || !tokens.length || tokens.length > 17) return bad()
      const items = removalIds(tokens, cfg, user, true)
      if (!items) return bad()
      await clearStaged(store, items)
      for (const x of items) {
        if (typeof x !== 'string') continue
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
      cursor = unpack(token, cfg, local ? 'stage' : 'part')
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
      if (local) return await stage(store, cfg, user, undefined, mime, total, data)
      // A multi-image request can exceed the function limit even when every
      // individual image fits. A single Files call is enough for each of those.
      if (data.length === total) {
        const form = new FormData()
        form.append('purpose', 'vision')
        form.append('expires_after[anchor]', 'created_at')
        form.append('expires_after[seconds]', '3600')
        form.append('file', new Blob([data], { type: mime }), 'reference.' + mime.split('/')[1])
        const uploaded = await call('files', form)
        if (!uploaded.ok) return uploadError(uploaded, 'file')
        return fileResult((await uploaded.json()).id, cfg, user)
      }
      const created = await call(
        'uploads',
        JSON.stringify({
          purpose: 'vision',
          filename: 'reference.' + mime.split('/')[1],
          bytes: total,
          mime_type: mime,
          expires_after: { anchor: 'created_at', seconds: 3600 },
        }),
      )
      if (!created.ok) return uploadError(created, 'create')
      const upload = await created.json()
      if (!valid(upload.id)) throw Error()
      cursor = { id: user.id, upload: upload.id, total, mime, bytes: 0, parts: [] }
    }
    if (data.length !== Math.min(total - cursor.bytes, chunkSize)) return bad()
    if (local) return await stage(store, cfg, user, cursor, mime, total, data)
    const url = 'uploads/' + cursor.upload
    const form = new FormData()
    form.append('data', new Blob([data]), 'image-part')
    const uploaded = await call(url + '/parts', form)
    if (!uploaded.ok) return uploadError(uploaded, 'part')
    const part = await uploaded.json()
    if (!valid(part.id)) throw Error()
    cursor.parts.push(part.id)
    cursor.bytes += data.length
    if (cursor.bytes < total) return json({ next: signed(cursor, cfg, 1200, 'part') })
    const completed = await call(url + '/complete', JSON.stringify({ part_ids: cursor.parts }))
    if (!completed.ok) return uploadError(completed, 'complete')
    const done = await completed.json()
    return fileResult(done.file?.id, cfg, user)
  } catch (error) {
    if (error instanceof RangeError) return fail('request_too_large', 413)
    console.warn(
      'Reference transfer failed [' + (local ? 'storage' : op === 'release' ? 'cleanup' : 'upload') + ']',
    )
    return fail(local ? 'staging_failed' : 'upload_failed', 502)
  }
}

function fileResult(file, cfg, user) {
  if (!valid(file) || !file.startsWith('file-')) throw Error()
  return json({ file_id: file, receipt: signed({ id: user.id, file }, cfg, 3600, 'remove') })
}

function removalIds(tokens, cfg, user, cleanup = false) {
  if (!Array.isArray(tokens) || tokens.length > 17 || !user.id) return
  const items = tokens.map((v) => (typeof v === 'string' ? unpack(v, cfg, 'remove') : null))
  if (
    items.some(
      (x) =>
        !x ||
        x.id !== user.id ||
        (x.partial && !cleanup) ||
        !(valid(x.file) || (cfg.background && valid(x.key))),
    )
  )
    return
  return items.map(({ file, key, mime, total }) => file ?? { key, mime, total })
}

export function requestUploads(req, cfg, user) {
  const receipts = req.headers.get('x-image-uploads')
  if (!receipts) return []
  if (receipts.length > 12000 || cfg.pub) return
  try {
    return removalIds(JSON.parse(receipts), cfg, user)
  } catch {
    return
  }
}
