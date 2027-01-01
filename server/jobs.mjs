import { source } from './activity.mjs'
import { measure } from './usage.mjs'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { config, fail, json, limited, privateHeaders, sameSite, session } from './access.mjs'
import { execute, provider, validated } from './studio.mjs'
import { requestUploads } from './transfer.mjs'
import { clearStaged } from './staged.mjs'

const day = 86400
const launchWindow = 10 * 60 * 1000
const operations = ['generate', 'edit', 'chat']
const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const hex = /^[a-f0-9]{64}$/
const digest = (cfg, ...values) =>
  createHmac('sha256', cfg.secret)
    .update(JSON.stringify(['jobs-v1', cfg.scope, ...values]))
    .digest('hex')
const matches = (a, b) =>
  typeof a === 'string' && hex.test(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const path = (key) => 'image-jobs/v1/' + key
const output = (key) => path(key) + '.result'
const stamp = (cfg, key, task) => ({ origin: cfg.origin, key, task, proof: digest(cfg, task, key) })

// Do not include browser credentials, prompts, image data or upload receipts in messages.
async function schedule(store, cfg, key, expires) {
  await store.publish(stamp(cfg, key, 'expire'), {
    idempotencyKey: 'expire-' + key,
    delaySeconds: Math.max(1, Math.ceil((expires - Date.now()) / 1000)),
    retentionSeconds: 2 * day,
  })
  await store.publish(stamp(cfg, key, 'run'), { idempotencyKey: 'run-' + key, retentionSeconds: 1800 })
}

async function read(store, key) {
  // A claim, status repair, acknowledgement or expiry may update this exact
  // version. A compressed download's weak ETag cannot be used with If-Match.
  const data = await store.read(path(key), { forUpdate: true })
  if (!data) return
  if (!data.etag) throw Error('Missing version')
  return { value: await new Response(data.stream).json(), etag: data.etag }
}
const write = (store, key, value, version) =>
  store.write(path(key), JSON.stringify(value), version, value.state === 'queued' ? 1 : 2)
function stateOf(value) {
  const now = Date.now()
  if (now >= value.expires) return 'expired'
  if (value.state === 'queued' && now - value.created >= launchWindow) return 'unstarted'
  if (value.state === 'running' && now - value.started > 330000) return 'unknown'
  return value.state
}
function summary(value, status = 200) {
  const state = stateOf(value)
  return json(
    { state, expires: value.expires, ...(state === 'failed' && { failure: value.failure }) },
    status,
  )
}

export async function jobs(req, env, store) {
  if (req.method !== 'POST') return fail('method_not_allowed', 405)
  if (!sameSite(req) || req.headers.has('authorization')) return fail('access_denied', 403)
  const cfg = config(req, env),
    user = session(req, cfg)
  if (!user) return fail('login_required', 401)
  if (!cfg.ready || !cfg.background || !store) return fail('background_unavailable', 503)
  const op = new URL(req.url).searchParams.get('op')
  const start = operations.includes(op)
  const id = req.headers.get('x-client-request-id') || ''
  const ticket = req.headers.get('x-image-ticket') || ''
  if ((!start && !['status', 'result', 'ack'].includes(op)) || !idPattern.test(id) || !hex.test(ticket))
    return fail('bad_input', 400)
  const blocked = start ? limited(req, 'studio', cfg.pub ? 5 : 100, 60) : limited(req, 'jobs', 300, 60)
  if (blocked) return blocked
  // A client ID is also in the usage log. It never grants access by itself.
  const key = digest(cfg, 'job', id),
    owner = digest(cfg, 'owner', id, ticket)
  const missing = () => fail('job_not_found', 404)
  try {
    let row = await read(store, key)
    if (!row && start) {
      const files = requestUploads(req, cfg, user)
      if (!files) return fail('bad_input', 400)
      const data = await validated(req, env, cfg, op, true, files)
      if (data instanceof Response) return data
      const created = Date.now()
      const value = {
        state: 'queued',
        created,
        expires: created + day * 1000,
        owner,
        ...(cfg.analytics && { client: source(req, cfg, user) }),
        input: { op, id, mime: req.headers.get('content-type'), data: data.raw.toString('base64'), files },
      }
      try {
        // Atomic create. A simultaneous submit must never overwrite the winner's input.
        row = { value, etag: await write(store, key, value) }
      } catch {
        row = await read(store, key)
        if (!row) throw Error('Not stored')
      }
    }
    if (!row || !matches(row.value.owner, owner)) return missing()
    const { value, etag } = row
    const state = stateOf(value)
    if (state === 'expired') return summary(value)
    // Blob creation is atomic. If a worker stopped after persisting the answer
    // but before updating its status, repair only the metadata, never the request.
    if (state === 'unknown' && op === 'status') {
      const data = await store.read(output(key))
      if (data) {
        await data.stream.cancel().catch(() => {})
        const done = { ...value, state: 'done' }
        await write(store, key, done, etag)
        return summary(done)
      }
    }
    if (state === 'queued' && (start || Date.now() - value.created > 20000)) {
      // Also covers the publisher disappearing after storing input, before sending.
      await schedule(store, cfg, key, value.expires)
    }
    if (start || op === 'status') return summary(value, start ? 202 : 200)
    if (op === 'ack' && state === 'saved') {
      await store.remove(output(key))
      return summary(value)
    }
    if (state !== 'done') return summary(value, 409)
    if (op === 'ack') {
      const saved = { state: 'saved', owner, expires: value.expires }
      await write(store, key, saved, etag)
      await store.remove(output(key))
      return summary(saved)
    }
    const data = await store.read(output(key))
    if (!data) return fail('result_unavailable', 503)
    return new Response(data.stream, {
      headers: {
        ...privateHeaders,
        'content-type': 'application/json',
        'cache-control': 'private, no-store, no-transform',
        ...(value.requestId && { 'x-request-id': value.requestId }),
      },
    })
  } catch {
    return fail('job_unavailable', 503)
  }
}

// The callback also requires a server HMAC. A forged HTTP callback cannot
// supply an upstream URL, choose a blob pathname, or start a paid request.
export async function consume(message, env, store, send = fetch) {
  const { origin, key, task, proof } = message || {}
  if (
    typeof origin !== 'string' ||
    !['run', 'expire'].includes(task) ||
    typeof key !== 'string' ||
    !hex.test(key)
  )
    return
  let cfg
  try {
    cfg = config(new Request(origin), env)
  } catch {
    return
  }
  if (!cfg.background || !matches(proof, digest(cfg, task, key))) return
  const row = await read(store, key)
  if (!row) return
  const { value, etag } = row
  if (task === 'expire') {
    if (Date.now() < value.expires) throw Error('Early delivery')
    await store.remove(output(key))
    // Keep only a short-lived receipt for duplicate detection. Blob TTL is also
    // a backstop if a deployment is removed before the cleanup delivery.
    if (value.state !== 'expired')
      await write(store, key, { owner: value.owner, expires: value.expires, state: 'expired' }, etag)
    return
  }
  if (!cfg.enabled || !cfg.ready || stateOf(value) !== 'queued') return
  const { input, owner, expires } = value
  if (!operations.includes(input.op) || digest(cfg, 'job', input.id) !== key) return
  const request = new Request(origin, {
    method: 'POST',
    headers: { 'content-type': input.mime },
    body: Buffer.from(input.data, 'base64'),
  })
  const prepared = await validated(request, env, cfg, input.op, true, input.files)
  // Read the complete originals before claiming. No charge can occur on a
  // missing part, and a competing delivery still has to win the same claim.
  if (typeof prepared.body === 'function') {
    try {
      prepared.body = await prepared.body(store)
    } catch {
      // Only the holder of the original version may terminate this job or
      // clean up. A racing delivery may already have finished with the files.
      await write(
        store,
        key,
        {
          state: 'failed',
          owner,
          expires,
          failure: { status: 409, data: { error: { code: 'reference_unavailable' } } },
        },
        etag,
      )
      console.warn('Reference transfer failed [read]')
      await clearStaged(store, input.files)
      return
    }
  }
  const meta = { owner, expires, started: Date.now() }
  if (prepared instanceof Response || stateOf(value) !== 'queued') {
    await write(store, key, { ...meta, state: 'unstarted' }, etag)
    await clearStaged(store, input.files)
    return
  }
  // Claim the exact queued version BEFORE the single paid call. This write
  // drops the prompt and all input bytes. A lost write acknowledgement or a
  // crashed worker can leave "running", but no delivery can spend again.
  const claim = await write(store, key, { ...meta, state: 'running' }, etag)
  if (!claim) throw Error('Missing claim')
  const call = provider(cfg, input.id, AbortSignal.timeout(260000), send)
  let final = { ...meta, state: 'unknown' }
  try {
    const response = await execute(input.op, prepared.body, call)
    const res = measure(response, cfg, value.client, prepared.stats, store)
    const requestId = res.headers.get('x-request-id')
    if (res.ok && res.headers.get('content-type') === 'application/json') {
      final.requestId = requestId
      const bytes = Buffer.from(await res.arrayBuffer())
      await store.write(output(key), bytes, undefined, 1)
      final = { ...meta, requestId, state: 'done' }
    } else if (res.ok) {
      // Background operations never request a live preview stream.
      await res.body?.cancel()
    } else if (res.status >= 400 && res.status < 500) {
      final = {
        ...meta,
        state: 'failed',
        failure: { status: res.status, requestId, data: await res.json() },
      }
    }
  } catch {
    // Never ask the provider to try again after an ambiguous network failure.
  } finally {
    try {
      await write(store, key, final, claim)
    } finally {
      // Receipts were checked in the signed-in session. Both storage paths also have expiry.
      await Promise.allSettled([
        clearStaged(store, input.files),
        ...input.files
          .filter((f) => typeof f === 'string')
          .map((file) => call('files/' + file, undefined, 'DELETE')),
      ])
    }
  }
}
