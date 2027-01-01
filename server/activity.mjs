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

// Vercel encodes non-ASCII city names as UTF-8 percent escapes. A malformed
// header must not interrupt sign-in, generation or an otherwise usable event.
function cityName(value) {
  if (!value || value.length > 900) return
  try {
    const name = decodeURIComponent(value.replaceAll('+', ' ')).normalize('NFC')
    if (
      name.length <= 100 &&
      /^[\p{L}\p{M}\p{N}\p{Zs}.'’ʻʼ·()/‐‑–-]+$/u.test(name) &&
      /\p{L}/u.test(name) &&
      !/^(unknown|undefined|null|n\/a)$/i.test(name.trim())
    )
      return name.trim().replace(/\p{Zs}+/gu, ' ')
  } catch {
    // Retain the country, region and IP when the city cannot be decoded.
  }
}

export function source(req, cfg, user) {
  const { headers } = req
  const code = headers.get('x-vercel-ip-country')?.toUpperCase()
  const country = code && /^[A-Z]{2}$/.test(code) ? code : undefined
  const area = headers.get('x-vercel-ip-country-region')?.toUpperCase()
  const region = country && area?.startsWith(country + '-') ? area.slice(3) : area
  return {
    method: user?.method || 'guest',
    session: sessionTag(cfg, user),
    device: device(headers.get('user-agent') || ''),
    country,
    region: country && region && /^[A-Z0-9]{1,3}$/.test(region) ? region : undefined,
    city: cityName(headers.get('x-vercel-ip-city')),
    network: clientAddress(headers),
  }
}

export async function history(cfg, store, options) {
  const data = await store.read(path(cfg), options)
  if (!data) return { events: [], days, limit }
  if (!data.etag) throw Error('Missing version')
  const rows = await new Response(data.stream).json()
  const since = Date.now() - days * 86400000
  return { events: rows.filter((e) => e.at >= since).slice(0, limit), etag: data.etag, days, limit }
}

// Only emit fixed labels. Provider messages can include private data.
export function storageIssue(err) {
  const message = [err?.name, err?.message].join(' ')
  if (/Precondition|ETag mismatch|already exists/i.test(message)) return 'version-conflict'
  if (/missing (version|claim)/i.test(message)) return 'missing-version'
  if (/denied|token|forbidden/i.test(message)) return 'access'
  if (/too many requests/i.test(message)) return 'rate-limit'
  if (/fetch failed|timeout|abort/i.test(message)) return 'network'
  return err instanceof SyntaxError ? 'invalid-json' : 'other'
}

async function append(cfg, event, store) {
  // The lightweight deployment never loads the storage SDK for logging.
  store ??= (await import('./job-store.mjs')).jobStore
  for (let attempt = 0; ; attempt++) {
    const { events, etag } = await history(cfg, store, { forUpdate: true })
    events.unshift(event)
    events.sort((a, b) => b.at - a.at)
    try {
      await store.write(path(cfg), JSON.stringify(events.slice(0, limit)), etag, days)
      return
    } catch (err) {
      // A concurrent create/update may win. Never overwrite a newer log or
      // repeat a write whose acknowledgement was lost.
      const reason = storageIssue(err)
      if (attempt >= 4 || reason !== 'version-conflict') {
        console.warn('Activity write failed [' + (etag ? 'update' : 'create') + ' ' + reason + ']')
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
    .catch((err) => console.warn('Activity write failed [read ' + storageIssue(err) + ']'))
  if (store?.defer) store.defer(pending)
  else waitUntil(pending)
}
