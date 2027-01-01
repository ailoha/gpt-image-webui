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

function subnet(address) {
  const ip = address?.split(',')[0].trim()
  if (isIP(ip) === 4) return ip.slice(0, ip.lastIndexOf('.')) + '.*'
  if (isIP(ip) === 6 && !ip.includes('%')) {
    const [left, right] = new URL('http://[' + ip + ']').hostname.slice(1, -1).split('::')
    const first = left ? left.split(':') : []
    const last = right ? right.split(':') : []
    while (first.length + last.length < 8) first.push('0')
    return [...first, ...last].slice(0, 3).join(':') + '::/48'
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
    network: subnet(req.headers.get('x-vercel-forwarded-for') || req.headers.get('x-real-ip')),
  }
}

export async function history(cfg, store) {
  const data = await store.read(path(cfg))
  if (!data) return { events: [], days, limit }
  if (!data.etag) throw Error('Missing version')
  const rows = await new Response(data.stream).json()
  const since = Date.now() - days * 86400000
  return { events: rows.filter((e) => e.at >= since).slice(0, limit), etag: data.etag, days, limit }
}

async function append(cfg, event, store) {
  // The lightweight deployment never loads the storage SDK for logging.
  store ??= (await import('./job-store.mjs')).jobStore
  for (let attempt = 0; ; attempt++) {
    const { events, etag } = await history(cfg, store)
    events.unshift(event)
    events.sort((a, b) => b.at - a.at)
    try {
      await store.write(path(cfg), JSON.stringify(events.slice(0, limit)), etag, days)
      return
    } catch (err) {
      // A concurrent create/update may win. Never overwrite a newer log or
      // repeat a write whose acknowledgement was lost.
      if (attempt >= 4 || !/Precondition|already exists/i.test(err.name + ' ' + err.message)) throw err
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
    .catch(() => console.warn('Activity write failed'))
  if (store?.defer) store.defer(pending)
  else waitUntil(pending)
}
