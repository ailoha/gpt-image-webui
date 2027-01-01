import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import { waitUntil } from '@vercel/functions'

// One small, private log per owner and site. No persistent device identifier.
const days = 30
const limit = 1000
const path = (cfg) => 'image-analytics/v1/' + cfg.analytics + '.json'
export function sessionTag(cfg, user) {
  if (user?.id)
    return createHmac('sha256', cfg.secret)
      .update('activity:' + user.id)
      .digest('hex')
      .slice(0, 16)
}

// Keep one validated address from the hosting platform, never the proxy chain.
// Existing records use the same field and contain only the old subnet.
function clientAddress(headers) {
  for (const name of ['x-vercel-forwarded-for', 'x-real-ip']) {
    const ip = headers.get(name)?.split(',', 1)[0].trim()
    if (ip && !ip.includes('%') && isIP(ip)) return ip
  }
}

// Reduce the user agent to a pair of known labels before persisting anything.
function device(ua) {
  const os = /Android/.test(ua) ? 'Android' : ua.match(/iPhone|iPad|iPod|Windows|Macintosh|Linux/)?.[0]
  const browser = [
    [/MicroMessenger/, 'WeChat'],
    [/Edg(?:A|iOS)?\//, 'Edge'],
    [/Firefox|FxiOS/, 'Firefox'],
    [/Chrome|CriOS/, 'Chrome'],
    [/Safari/, 'Safari'],
  ].find(([pattern]) => pattern.test(ua))?.[1]
  return [os === 'Macintosh' ? 'Mac' : os, browser].filter(Boolean).join(' · ')
}

export function source(req, cfg, user) {
  const country = req.headers.get('x-vercel-ip-country') || ''
  return {
    method: user?.method || 'guest',
    session: sessionTag(cfg, user),
    device: device(req.headers.get('user-agent') || ''),
    country: /^[A-Z]{2}$/.test(country) ? country : undefined,
    network: clientAddress(req.headers),
  }
}

export async function history(cfg, store, forUpdate = false) {
  const data = await store.read(path(cfg), { forUpdate })
  if (!data) return { events: [], days, limit }
  if (!data.etag) throw Error('Missing version')
  const rows = await new Response(data.stream).json()
  const since = Date.now() - days * 86400000
  return { events: rows.filter((e) => e.at >= since).slice(0, limit), etag: data.etag, days, limit }
}

// Never log a provider message, pathname, IP address or event payload.
function warn(stage, err) {
  const message = String(err?.message ?? '')
  const reason =
    [
      [/Precondition|ETag mismatch/i, 'version-conflict'],
      [/already exists/i, 'already-exists'],
      [/missing version/i, 'missing-version'],
      [/too many requests/i, 'rate-limit'],
      [/denied|token|forbidden/i, 'access'],
      [/ttl|expir/i, 'expiry'],
      [/content type/i, 'content-type'],
      [/ETag|if.match/i, 'invalid-version'],
      [/overwrite/i, 'overwrite'],
      [/abort|timeout/i, 'timeout'],
      [/fetch failed/i, 'network'],
    ].find(([pattern]) => pattern.test(message))?.[1] ??
    message.match(/^Vercel Blob: Failed to fetch blob: ([45]\d\d)\b/)?.[1] ??
    (err instanceof SyntaxError ? 'invalid-json' : err instanceof TypeError ? 'type' : 'other')
  const kind = err?.constructor?.name
  const sdk =
    /^Blob[A-Z][a-zA-Z]{1,36}(Error|Limited|Available)$/.test(kind) || kind === 'BlobError'
      ? ' ' + kind
      : ''
  console.warn('Activity write failed [' + stage + ' ' + reason + sdk + ']')
}

// One read-back per live instance while verifying the storage fix. Checking
// the result must never retry the write or expose any of the stored fields.
let checked = false
async function confirmWrite(cfg, store, event) {
  checked = true
  const { events } = await history(cfg, store)
  const saved = events.find(
    (row) => row.at === event.at && row.action === event.action && row.network === event.network,
  )
  if (saved && isIP(saved.network)) console.info('Activity write verified')
  else console.warn('Activity write verification failed')
}

async function append(cfg, event, store) {
  // The lightweight deployment never loads the storage SDK for logging.
  store ??= (await import('./job-store.mjs')).jobStore
  for (let attempt = 0; ; attempt++) {
    const { events, etag } = await history(cfg, store, true)
    events.unshift(event)
    events.sort((a, b) => b.at - a.at)
    try {
      await store.write(path(cfg), JSON.stringify(events.slice(0, limit)), etag, days)
      if (!checked && !store.defer) return confirmWrite(cfg, store, event)
      return
    } catch (err) {
      // A concurrent create/update may win. Never overwrite a newer log or
      // repeat a write whose acknowledgement was lost.
      if (attempt >= 4 || !/Precondition|already exists/i.test(err.name + ' ' + err.message)) {
        const stage = !etag ? 'create' : /^W\//i.test(etag) ? 'update-weak' : 'update'
        warn(stage, err)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 15 + Math.random() * 40))
    }
  }
}

// Visibility is best effort. Storage failures must never change an authorization
// decision or cause an upstream retry. Tests can supply a private in-memory store.
export function record(cfg, client, action, store, usage) {
  if (!cfg.analytics || !client) return
  const pending = Promise.resolve(usage)
    .then((fields) => append(cfg, { at: Date.now(), ...client, action, ...fields }, store))
    .catch((err) => warn('read', err))
  if (store?.defer) store.defer(pending)
  else waitUntil(pending)
}
