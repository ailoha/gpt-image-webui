import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { record, source } from './activity.mjs'

const age = 12 * 60 * 60
const now = () => Math.floor(Date.now() / 1000)
const nonce = () => randomBytes(32).toString('base64url')
const hash = (value) => createHash('sha256').update(value).digest()
const mac = (key, value) => createHmac('sha256', key).update(value).digest('base64url')
const equal = (a, b) => timingSafeEqual(hash(a), hash(b))
export const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
}
export function json(body, status = 200, extra = {}) {
  return Response.json(body, { status, headers: { ...privateHeaders, ...extra } })
}
export const fail = (code, status, headers) => json({ error: { code } }, status, headers)

export function originOf(req) {
  const u = new URL(req.url)
  // Use the origin established by the HTTP adapter. Do not trust arbitrary forwarded Host values.
  return u.origin
}
export function sameSite(req) {
  const site = req.headers.get('sec-fetch-site')
  return (
    req.method === 'POST' &&
    req.headers.get('origin') === originOf(req) &&
    (!site || site === 'same-origin') &&
    req.headers.get('x-image-webui') === '1'
  )
}

// Count Unicode code points, including supplementary CJK characters. Match the
// original password exactly. Only the minimum length ignores outer whitespace.
function passwordIssue(value, key) {
  if (!value) return
  const trimmed = value.trim()
  if (!value.isWellFormed() || /[\r\n]/.test(value) || /^sk-/i.test(trimmed) || (key && trimmed === key))
    return 'password_invalid'
  if (Array.from(value).length > 256) return 'password_length'
  if (Array.from(trimmed).length >= 12) return

  // Chinese input methods also use fullwidth symbols such as ～ and ＋, which
  // Unicode classifies as symbols rather than punctuation. Count each once.
  if (!/\p{Script=Han}/u.test(trimmed)) return 'password_length'
  const units = trimmed.match(/[\p{Script=Han}\p{Punctuation}[\p{Symbol}&&[\uFF00-\uFFEF]]]/gv)
  if (!units || units.length < 8) return 'password_length'
}

export function config(req, env = process.env) {
  const origin = originOf(req)
  const rawPassword = env.ACCESS_PASSWORD || ''
  const pub = env.ALLOW_PUBLIC_ACCESS === 'true'
  const client = env.GITHUB_CLIENT_ID?.trim() || ''
  const ghSecret = env.GITHUB_CLIENT_SECRET?.trim() || ''
  const owner = env.GITHUB_USER_ID?.trim() || ''
  const callbackOrigin = env.SITE_ORIGIN?.trim().replace(/\/$/, '') || ''
  const github = !!(
    client &&
    ghSecret &&
    /^[1-9]\d{0,18}$/.test(owner) &&
    /^https:\/\/[a-z0-9.-]+(?::\d+)?$/.test(callbackOrigin)
  )
  const githubSet = !!(client || ghSecret || owner)
  const key = env.OPENAI_API_KEY?.trim() || ''
  const project = env.OPENAI_PROJECT_ID?.trim() || ''
  const organization = env.OPENAI_ORG_ID?.trim() || ''
  const ready =
    !!key && /^[!-~]+$/.test(key) && [project, organization].every((v) => /^[a-zA-Z0-9_-]{0,128}$/.test(v))
  // Each private method must stand on its own. An invalid credential must
  // never count as absent when checking for a public/private conflict.
  const issue = passwordIssue(rawPassword, key)
  const password = issue ? '' : rawPassword
  const conflict = pub && !!(rawPassword || githubSet)
  const enabled = pub ? !conflict : !!(password || github)
  const setupIssue = conflict ? 'conflict' : issue || (githubSet && !github ? 'github' : undefined)
  const secret = mac(
    env.SESSION_SECRET || key || ghSecret || rawPassword,
    JSON.stringify([
      'session-v1',
      origin,
      rawPassword,
      client,
      ghSecret,
      owner,
      callbackOrigin,
      env.SESSION_VERSION || '1',
      key,
    ]),
  )
  const scope = mac(key, JSON.stringify(['studio-v1', organization, project])).slice(0, 32)
  const local = !env.VERCEL && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)
  const storage = !!(env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID)
  const analytics =
    env.ANALYTICS_ENABLED === 'true' && storage && enabled && !pub && github
      ? hash(JSON.stringify([env.VERCEL_PROJECT_ID || '', callbackOrigin, owner])).toString('hex')
      : undefined
  return {
    enabled,
    analytics,
    background: env.BACKGROUND_JOBS === 'true' && storage,
    setupIssue,
    ready,
    pub,
    origin,
    password,
    client,
    ghSecret,
    owner,
    github,
    callbackOrigin,
    secret,
    scope,
    local,
    key,
    project,
    organization,
  }
}

export function signed(value, cfg, seconds, kind) {
  const body = Buffer.from(JSON.stringify({ kind, exp: now() + seconds, ...value })).toString('base64url')
  return body + '.' + mac(cfg.secret, body)
}
export function unpack(data, cfg, kind) {
  if (!data || data.length > 2400) return
  const parts = data.split('.')
  if (parts.length !== 2 || !equal(mac(cfg.secret, parts[0]), parts[1])) return
  try {
    const parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString())
    if (parsed.kind === kind && parsed.exp > now()) return parsed
  } catch {}
}
const name = (cfg, kind) => (cfg.local ? '' : '__Host-') + 'image-' + kind
function cookie(cfg, kind, data, seconds = 0) {
  return (
    name(cfg, kind) +
    '=' +
    (data ? signed(data, cfg, seconds, kind) : '') +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
    seconds +
    (cfg.local ? '' : '; Secure')
  )
}
function read(req, cfg, kind) {
  const prefix = name(cfg, kind) + '='
  const parts = (req.headers.get('cookie') || '')
    .split(';')
    .map((x) => x.trim())
    .filter((x) => x.startsWith(prefix))
  if (parts.length === 1) return unpack(parts[0].slice(prefix.length), cfg, kind)
}
export function session(req, cfg) {
  if (!cfg.enabled) return
  if (cfg.pub) return { method: 'public' }
  const s = read(req, cfg, 'session')
  if ((s?.method === 'password' && cfg.password) || (s?.method === 'github' && cfg.github)) return s
}
function describe(cfg, s) {
  return {
    configured: cfg.enabled,
    ...(cfg.setupIssue && { setupIssue: cfg.setupIssue }),
    password: cfg.enabled && !!cfg.password,
    github: cfg.enabled && cfg.github,
    ...(cfg.enabled && cfg.github && { githubOrigin: cfg.callbackOrigin }),
    ...(cfg.analytics && { analytics: true }),
    authenticated: !!s,
    ...(s && {
      method: s.method,
      expires: s.exp,
      scope: cfg.scope,
      ready: cfg.ready,
      ...(cfg.background && { background: true }),
    }),
  }
}

// Per-instance, bounded backstop. Use the platform firewall for deployment-wide quotas.
const windows = new Map()
export function limited(req, bucket, max, seconds, stamp = now()) {
  const ip = (req.headers.get('x-vercel-forwarded-for') || req.headers.get('x-real-ip') || 'local')
    .split(',')[0]
    .trim()
    .slice(0, 64)
  const id = bucket + ':' + ip
  let state = windows.get(id)
  if (!state || state.until <= stamp) {
    if (windows.size >= 4096) windows.delete(windows.keys().next().value)
    state = { until: stamp + seconds, n: 0 }
    windows.set(id, state)
  }
  if (++state.n > max) return fail('too_many_requests', 429, { 'Retry-After': String(state.until - stamp) })
}
export async function bounded(req, limit) {
  if (!req.body) throw new Error('empty')
  if (Number(req.headers.get('content-length')) > limit) throw new RangeError()
  const reader = req.body.getReader()
  const parts = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new RangeError()
    }
    parts.push(value)
  }
  return Buffer.concat(parts, size)
}

function redirect(to, cookies = []) {
  const headers = new Headers({ ...privateHeaders, location: to })
  for (const field of cookies) headers.append('set-cookie', field)
  return new Response(null, { status: 303, headers })
}
function login(cfg, method, log) {
  const data = { method, id: nonce() }
  log('login', data)
  return { info: describe(cfg, { ...data, exp: now() + age }), header: cookie(cfg, 'session', data, age) }
}

async function oauth(req, cfg, op, params, send, log) {
  if (!cfg.github || cfg.origin !== cfg.callbackOrigin) return fail('access_denied', 403)
  const redirect_uri = cfg.callbackOrigin + '/api/auth?op=callback'
  const client_id = cfg.client
  if (op === 'github') {
    const state = nonce(),
      verifier = nonce()
    const qs = new URLSearchParams({
      client_id,
      redirect_uri,
      state,
      allow_signup: 'false',
      scope: '',
      code_challenge_method: 'S256',
      code_challenge: hash(verifier).toString('base64url'),
    })
    const analytics = !!cfg.analytics && params.get('target') === 'analytics'
    return redirect('https://github.com/login/oauth/authorize?' + qs, [
      cookie(cfg, 'oauth', { state, verifier, analytics }, 600),
    ])
  }
  const clear = cookie(cfg, 'oauth')
  const attempt = read(req, cfg, 'oauth')
  const target = cfg.analytics && attempt?.analytics ? '/analytics' : '/'
  const denied = () => {
    if (attempt) log('denied', { method: 'github' })
    return redirect(target + '?auth=denied', [clear])
  }
  const code = params.get('code')
  if (!attempt || !code || code.length > 512 || !equal(attempt.state, params.get('state') || ''))
    return denied()
  const common = { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000) }
  try {
    const exchange = await send('https://github.com/login/oauth/access_token', {
      ...common,
      method: 'POST',
      headers: { accept: 'application/json' },
      body: new URLSearchParams({
        client_id,
        client_secret: cfg.ghSecret,
        code,
        redirect_uri,
        code_verifier: attempt.verifier,
      }),
    })
    if (!exchange.ok) return denied()
    const token = (await exchange.json()).access_token
    if (!token) return denied()
    const who = await send('https://api.github.com/user', {
      ...common,
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/vnd.github+json',
        'user-agent': 'gpt-image-webui',
      },
    })
    if (!who.ok || String((await who.json()).id) !== cfg.owner) return denied()
    return redirect(target, [clear, login(cfg, 'github', log).header])
  } catch {
    return denied()
  }
}

export async function auth(req, env = process.env, send = fetch, store) {
  const cfg = config(req, env)
  const log = (action, user) => {
    if (cfg.analytics && (user?.id || !limited(req, 'anonymous-activity', 16, 60)))
      record(cfg, source(req, cfg, user), action, store)
  }
  const params = new URL(req.url).searchParams
  const op = params.get('op') || 'status'
  if (req.method === 'GET' && op === 'status') {
    const user = session(req, cfg)
    // Only an initial workspace load requests a visit. Status checks and the
    // owner's dashboard do not increase the count.
    if (
      req.headers.get('x-image-visit') === '1' &&
      (!req.headers.has('sec-fetch-site') || req.headers.get('sec-fetch-site') === 'same-origin')
    )
      log('visit', user)
    return json(describe(cfg, user))
  }
  if (req.method === 'GET' && cfg.enabled && (op === 'github' || op === 'callback'))
    return oauth(req, cfg, op, params, send, log)
  if (req.method !== 'POST') return fail('method_not_allowed', 405)
  if (!sameSite(req)) return fail('access_denied', 403)
  if (op === 'logout') {
    const user = session(req, cfg)
    if (user) log('logout', user)
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(cfg, 'session') })
  }
  if (!cfg.enabled || op !== 'login' || !cfg.password) return fail('access_denied', 403)
  const blocked = limited(req, 'login', 8, 600)
  if (blocked) {
    log('blocked', { method: 'password' })
    return blocked
  }
  let password
  try {
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return fail('bad_input', 400)
    password = JSON.parse((await bounded(req, 2048)).toString()).password
  } catch {
    return fail('bad_input', 400)
  }
  if (typeof password !== 'string' || !equal(password, cfg.password)) {
    log('denied', { method: 'password' })
    return fail('access_denied', 401)
  }
  const result = login(cfg, 'password', log)
  return json(result.info, 200, { 'Set-Cookie': result.header })
}
