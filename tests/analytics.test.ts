import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { analytics } from '../api/analytics.js'
import { auth, config, signed } from '../server/access.mjs'
import { record, source } from '../server/activity.mjs'
import { placeNames } from '../server/places/index.mjs'
import { studio } from '../server/studio.mjs'
import { jobs, consume } from '../server/jobs.mjs'
import { memoryStore } from './store.mjs'

const origin = 'https://owner.invalid'
const env = {
  ACCESS_PASSWORD: 'test password only',
  OPENAI_API_KEY: 'mock-key',
  GITHUB_CLIENT_ID: 'fixture',
  GITHUB_CLIENT_SECRET: 'github-test-only',
  GITHUB_USER_ID: '42',
  SITE_ORIGIN: origin,
  BACKGROUND_JOBS: 'true',
  BLOB_STORE_ID: 'mock',
  ANALYTICS_ENABLED: 'true',
}
const image = {
  model: 'gpt-image-2.6-flare',
  size: '3840x2160',
  quality: 'max',
  complexity: 'high',
  background: 'auto',
  output_format: 'png',
}
const input = { ...image, n: 1, prompt: 'private-prompt' }
const usage = {
  input_tokens: 20,
  output_tokens: 50,
  total_tokens: 70,
  input_tokens_details: { text_tokens: 5, image_tokens: 15 },
}
const cfg = config(new Request(origin), env)
const cookie = (method = 'github') =>
  '__Host-image-session=' + signed({ method, id: 'private-session-id' }, cfg, 600, 'session')
const noNetwork = () => {
  throw Error('No network in tests')
}
const get = (path: string, value = '', headers = {}) =>
  new Request(origin + '/api/' + path, { headers: { cookie: value, ...headers } })
function post(path: string, body: unknown, extra = {}) {
  return new Request(origin + '/api/' + path, {
    method: 'POST',
    headers: {
      origin,
      'x-image-webui': '1',
      cookie: cookie('password'),
      ...(!(body instanceof FormData) && { 'content-type': 'application/json' }),
      ...extra,
    },
    body: body instanceof FormData ? body : JSON.stringify(body),
  })
}
function fixture() {
  const pending: Promise<unknown>[] = []
  const store = { ...memoryStore(), defer: (task: Promise<unknown>) => pending.push(task) }
  async function report(account = cookie()) {
    await Promise.all(pending)
    const response = await analytics(get('analytics', account), env, store)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control')!, /private, no-store/)
    return response.json()
  }
  return { store, report }
}

test('the production host serves both analytics paths without a catch-all rewrite', () => {
  const { rewrites } = JSON.parse(readFileSync('vercel.json', 'utf8'))
  for (const source of ['/analytics', '/analytics/']) {
    assert(
      rewrites.some(
        (rule: { source: string; destination: string }) =>
          rule.source === source && rule.destination === '/index.html',
      ),
    )
  }
})

test('off by default, requires a private site, storage and the signed GitHub owner session', async () => {
  const { store } = fixture()
  for (const changes of [
    { ANALYTICS_ENABLED: '1' },
    { ANALYTICS_ENABLED: undefined },
    { GITHUB_USER_ID: '' },
    { BLOB_STORE_ID: '' },
    { ALLOW_PUBLIC_ACCESS: 'true' },
    {
      ALLOW_PUBLIC_ACCESS: 'true',
      ACCESS_PASSWORD: '',
      GITHUB_CLIENT_ID: '',
      GITHUB_CLIENT_SECRET: '',
      GITHUB_USER_ID: '',
    },
  ]) {
    const off = { ...env, ...changes }
    const info = await auth(get('auth', cookie(), { 'x-image-visit': '1' }), off, noNetwork, store)
    assert.equal((await info.json()).analytics, undefined)
    assert.equal((await analytics(get('analytics', cookie()), off, store)).status, 404)
  }
  assert.equal(store.rows.size, 0)
  assert.equal((await analytics(get('analytics'), env, store)).status, 401)
  assert.equal((await analytics(get('analytics', cookie() + 'a'), env, store)).status, 401)
  assert.equal((await analytics(get('analytics', cookie('password')), env, store)).status, 403)
  assert.equal((await analytics(post('analytics', {}), env, store)).status, 405)
  assert.equal(
    (await analytics(get('analytics', cookie(), { 'sec-fetch-site': 'cross-site' }), env, store)).status,
    403,
  )
  assert.equal((await analytics(get('analytics', cookie()), env, { read: noNetwork })).status, 503)
  assert.equal(
    (await analytics(get('analytics', cookie()), { ...env, GITHUB_USER_ID: '61' }, store)).status,
    401,
  )
})

test('fixed OAuth destination, account checks and session privacy and complete visit addresses', async () => {
  const { store, report } = fixture()
  async function callback(target: string, id: number) {
    const redirect = await auth(get('auth?op=github&target=' + target), env, noNetwork, store)
    const state = new URL(redirect.headers.get('location')!).searchParams.get('state')
    const token = redirect.headers.get('set-cookie')!.split(';')[0]
    return auth(
      get('auth?op=callback&code=test&state=' + state, token),
      env,
      async (url: string) =>
        Response.json(url.endsWith('/user') ? { id } : { access_token: 'oauth-token' }),
      store,
    )
  }
  assert.equal((await callback('https://evil.invalid', 42)).headers.get('location'), '/')
  assert.equal((await callback('analytics', 17)).headers.get('location'), '/analytics?auth=denied')
  const ok = await callback('analytics', 42)
  assert.equal(ok.headers.get('location'), '/analytics')
  const session = ok.headers.getSetCookie()[1].split(';')[0]
  const headers = {
    'x-image-visit': '1',
    'user-agent': 'iPhone Safari/600 secret-ua',
    'x-vercel-forwarded-for': '203.0.113.97',
    'x-vercel-ip-country': 'JP',
    'x-vercel-ip-country-region': '14',
    'x-vercel-ip-city': 'Yokohama',
  }
  const info = await auth(get('auth', session, headers), env, noNetwork, store)
  const status = await info.json()
  assert.equal(status.analytics, true)
  assert.doesNotMatch(JSON.stringify(status), /203\.0\.113\.97|Yokohama|Kanagawa/)
  await auth(get('auth', session), env, noNetwork, store)
  await auth(get('auth', '', { ...headers, 'sec-fetch-site': 'cross-site' }), env, noNetwork, store)
  await auth(
    get('auth', '', { ...headers, 'x-vercel-forwarded-for': '2001:db8::17' }),
    env,
    noNetwork,
    store,
  )
  assert.equal(
    (await auth(post('auth?op=login', { password: 'never-store-me' }), env, noNetwork, store)).status,
    401,
  )
  const login = await auth(post('auth?op=login', { password: env.ACCESS_PASSWORD }), env, noNetwork, store)
  assert.equal(login.status, 200)
  await auth(
    post('auth?op=logout', {}, { cookie: login.headers.get('set-cookie')!.split(';')[0] }),
    env,
    noNetwork,
    store,
  )
  const data = await report(session)
  const rows = data.events
  assert.equal(rows.length, 8)
  assert.equal(rows.filter((r: any) => r.action === 'visit').length, 2)
  assert.equal(rows.filter((r: any) => r.session === data.current).length, 2)
  assert.equal(rows.find((r: any) => r.method === 'guest').network, '2001:db8::17')
  const visit = rows.find((r: any) => r.action === 'visit' && r.method === 'github')
  assert.equal(visit.network, '203.0.113.97')
  assert.equal(visit.country, 'JP')
  assert.equal(visit.region, '14')
  assert.equal(visit.city, 'Yokohama')
  assert.equal(data.places['JP-14']['zh-CN'], '神奈川县')
  assert.equal(data.places['JP-14'].en, 'Kanagawa')
  assert.equal(data.places['JP-14/Yokohama']['zh-CN'], '横滨市')
  assert.equal(Object.keys(data.places).length, 2)
  assert.equal(visit.device, 'iPhone · Safari')
  assert.doesNotMatch(
    JSON.stringify(data),
    /never-store-me|test password|secret-ua|oauth-token|mock-key|private-session-id|etag|__Host/,
  )
})

test('record just the validated edge address, never a free-form proxy header', () => {
  const address = (headers: Record<string, string>) => source(get('auth', '', headers), cfg).network
  const ipv6 = '2001:0db8:abcd:1234:1234:5678:0123:abcd'
  assert.equal(
    address({ 'x-vercel-forwarded-for': ' 203.0.113.201, 198.51.100.1', 'x-real-ip': '192.0.2.5' }),
    '203.0.113.201',
  )
  assert.equal(address({ 'x-real-ip': ipv6 }), ipv6)
  assert.equal(address({ 'x-vercel-forwarded-for': '::ffff:192.0.2.1' }), '::ffff:192.0.2.1')
  assert.equal(address({ 'x-vercel-forwarded-for': 'invalid', 'x-real-ip': '192.0.2.17' }), '192.0.2.17')
  assert.equal(address({ 'x-forwarded-for': '192.0.2.17', 'cf-connecting-ip': '192.0.2.18' }), undefined)
  for (const value of ['', '203.0.113.256', '203.0.113.9:888', '8x', 'fe80::1%invalid', 'foo, 192.0.2.1'])
    assert.equal(address({ 'x-vercel-forwarded-for': value }), undefined)
})

test('IP location uses only Vercel headers and never records coordinates or postal codes', () => {
  const locate = (headers: Record<string, string>) => source(get('auth', '', headers), cfg)
  const raw = {
    'x-vercel-ip-country': 'cn',
    'x-vercel-ip-country-region': 'CN-GD',
    'x-vercel-ip-city': encodeURIComponent('深圳市'),
    'x-vercel-ip-latitude': '12.34567',
    'x-vercel-ip-longitude': '76.54321',
    'x-vercel-ip-postal-code': '0001212',
    'x-vercel-id': 'sfo1::fra1::abc',
    'x-vercel-ip-timezone': 'Asia/Shanghai',
  }
  const client = locate(raw)
  assert.equal(client.country, 'CN')
  assert.equal(client.region, 'GD')
  assert.equal(client.city, '深圳市')
  assert.doesNotMatch(JSON.stringify(client), /12\.34567|76\.54321|0001212|sfo1|Shanghai/)
  const proxy = locate({
    'x-vercel-id': 'sfo1::fra1',
    'cf-ipcountry': 'CN',
    'x-ip-country-region': 'GD',
    'x-forwarded-city': 'Guangzhou',
    'cf-ipcity': 'Guangzhou',
  })
  assert.equal(proxy.country, undefined)
  assert.equal(proxy.region, undefined)
  assert.equal(proxy.city, undefined)
  for (const [input, city] of [
    ['San%20Francisco', 'San Francisco'],
    ['New+York', 'New York'],
    ['Sa%CC%83o%20Paulo', 'São Paulo'],
    ['Xi%27an', "Xi'an"],
    [encodeURIComponent('臺北市'), '臺北市'],
    [encodeURIComponent('القاهرة'), 'القاهرة'],
    ['Saint-%C3%89tienne', 'Saint-Étienne'],
  ])
    assert.equal(locate({ 'x-vercel-ip-city': input }).city, city)
})

test('incomplete and malformed geolocation never breaks access or loses valid fields', async () => {
  const { store, report } = fixture()
  const headers = {
    'x-vercel-ip-country': 'CN',
    'x-vercel-ip-country-region': '33',
    'x-real-ip': '192.0.2.5',
  }
  const locate = (area: string, city: string) =>
    source(
      get('auth', '', {
        ...headers,
        'x-vercel-ip-country-region': area,
        'x-vercel-ip-city': city,
      }),
      cfg,
    )
  for (const city of [
    '%',
    '%A1',
    'X%0A',
    '%00a',
    '%3Cscript%3E',
    '1234',
    'unknown',
    'X%E2%80%AEy',
    'A'.repeat(101),
    'B'.repeat(901),
    'x%2520Y',
  ]) {
    const row = locate('33', city)
    assert.equal(row.city, undefined, city)
    assert.equal(row.region, '33')
    assert.equal(row.network, '192.0.2.5')
  }
  for (const region of ['', 'US-GA', 'Guangdong', 'a,b', '22:1', 'A 2']) {
    const row = locate(region, 'Hangzhou')
    assert.equal(row.region, undefined)
    assert.equal(row.city, 'Hangzhou')
    assert.equal(row.country, 'CN')
  }
  const login = await auth(
    post(
      'auth?op=login',
      { password: env.ACCESS_PASSWORD },
      {
        ...headers,
        'x-vercel-ip-city': '%E0%A4%A',
      },
    ),
    env,
    noNetwork,
    store,
  )
  assert.equal(login.status, 200)
  const { events, places } = await report()
  assert.equal(events.length, 1)
  assert.equal(events[0].city, undefined)
  assert.equal(places['CN-33']['zh-CN'], '浙江省')
  assert.equal(places['CN-33'].en, 'Zhejiang')
})

test('names are localized by country and province, include only reported places and never fill old records', () => {
  const rows = [
    ['CN', 'JS', 'Suzhou'],
    ['CN', '34', 'Suzhou'],
    ['CN', '44', 'Guangzhou Shi'],
    ['CN', 'SN', 'Xi’an'],
    ['CN', 'SC', 'Chengdu'],
    ['CN', 'GD', 'Unknown Town'],
    ['CN', 'GD', 'constructor'],
    ['US', 'CA', 'San Francisco'],
    ['CA', 'ON', 'Ottawa'],
    ['GB', 'ENG', 'London'],
    ['JP', '13', 'Tokyo'],
    ['CN', 'ZZZ', 'Suzhou'],
  ].map(([country, region, city]) => ({ country, region, city }))
  const labels = placeNames([...rows, ...rows, { country: 'CN' }, {}])
  assert.equal(labels['CN-JS/Suzhou']['zh-CN'], '苏州市')
  assert.equal(labels['CN-34/Suzhou']['zh-CN'], '宿州市')
  assert.equal(labels['CN-44/Guangzhou Shi']['zh-TW'], '廣州市')
  assert.equal(labels['CN-SN/Xi’an']['zh-CN'], '西安市')
  assert.equal(labels['CN-SC/Chengdu']['zh-CN'], '成都市')
  assert.equal(labels['CN-GD/Unknown Town'], undefined)
  assert.equal(labels['CN-GD/constructor'], undefined)
  assert.equal(labels['CN-ZZZ/Suzhou'], undefined)
  assert.equal(labels['US-CA'].en, 'California')
  assert.equal(labels['US-CA/San Francisco']['zh-CN'], '旧金山')
  assert.equal(labels['US-CA/San Francisco']['zh-TW'], '舊金山')
  assert.equal(labels['CA-ON'].en, 'Ontario')
  assert.equal(labels['GB-ENG'].es, 'Inglaterra')
  assert.equal(labels['JP-13'].ja, '東京都')
  assert.equal(labels['CN-SH'], undefined)
  assert.deepEqual(placeNames([{ country: 'US' }, {}]), {})
})

test('old masked networks stay unchanged and only the owner can read new addresses', async () => {
  const { store, report } = fixture()
  const headers = {
    'x-real-ip': '203.0.113.99',
    'x-vercel-ip-country': 'CN',
    'x-vercel-ip-country-region': 'GD',
    'x-vercel-ip-city': 'Shenzhen',
  }
  for (const network of ['203.0.113.*', '2001:db8:abcd::/48']) {
    record(cfg, { ...source(get('auth'), cfg), network }, 'visit', store)
  }
  const login = await auth(
    post('auth?op=login', { password: env.ACCESS_PASSWORD }, headers),
    env,
    noNetwork,
    store,
  )
  assert.equal(login.status, 200)
  assert.doesNotMatch(JSON.stringify(await login.json()), /203\.0\.113\.99|Shenzhen|广东省/)
  const { events, places } = await report()
  assert.equal(places['CN-GD/Shenzhen']['zh-CN'], '深圳市')
  assert.equal(events.find((r: any) => r.action === 'login').city, 'Shenzhen')
  assert(events.filter((r: any) => r.action === 'visit').every((r: any) => !r.city && !r.region))
  assert.deepEqual(events.map((r: any) => r.network).sort(), [
    '2001:db8:abcd::/48',
    '203.0.113.*',
    '203.0.113.99',
  ])
  for (const authCookie of ['', cookie('password')]) {
    const denied = await analytics(get('analytics', authCookie), env, store)
    assert.equal(denied.status, authCookie ? 403 : 401)
    assert.doesNotMatch(JSON.stringify(await denied.json()), /203\.0\.113|Shenzhen|广东省|深圳市|places/)
  }
})

test('large and chunked image responses are forwarded intact and counted once without recording content', async () => {
  const { store, report } = fixture()
  const bytes = JSON.stringify({
    data: [
      { b64_json: 'A'.repeat(8_400_000), revised_prompt: 'private-rewrite' },
      { b64_json: 'ZGVtby1pbWFnZQ==', encrypted_edit_state: 'secret-edit-state' },
    ],
    usage,
  })
  const res = await studio(
    post(
      'studio?op=generate',
      { ...input, n: 2 },
      {
        'x-real-ip': '198.51.100.90',
        'x-vercel-ip-country': 'US',
        'x-vercel-ip-country-region': 'CA',
        'x-vercel-ip-city': 'San%20Jose',
      },
    ),
    env,
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            for (let i = 0; i < bytes.length; i += 32767) c.enqueue(Buffer.from(bytes.slice(i, i + 32767)))
            c.close()
          },
        }),
        { headers: { 'content-type': 'application/json', 'x-request-id': 'req_not_for_analytics' } },
      ),
    store,
  )
  assert.equal(res.headers.get('x-request-id'), 'req_not_for_analytics')
  assert.equal((await res.text()) === bytes, true)
  assert.equal((await studio(post('studio?op=generate', {}), env, noNetwork, store)).status, 400)
  await studio(post('studio?op=models', {}), env, async () => Response.json({ data: [] }), store)
  const { events } = await report()
  assert.equal(events.length, 1)
  const [row] = events
  assert.equal(row.network, '198.51.100.90')
  assert.equal(row.region, 'CA')
  assert.equal(row.city, 'San Jose')
  assert.equal(row.state, 'ok')
  assert.equal(row.action, 'generate')
  assert.equal(row.images, 2)
  assert.equal(row.tokens, 70)
  assert.equal(row.size, '3840x2160')
  assert.equal(row.cost, 0.001645)
  assert.doesNotMatch(JSON.stringify(events), /private-|ZGVtb|secret-|req_not|AAAAA|b64_json/)
})

test('SSE previews, edit completion, browser cancellation and upstream errors stay separate', async () => {
  const { store, report } = fixture()
  const form = new FormData()
  for (const [k, v] of Object.entries({ ...input, stream: true, partial_images: 1 }))
    form.append(k, String(v))
  form.append('image[]', new Blob(['private reference'], { type: 'image/png' }), 'test.png')
  const preview = 'data: {"type":"image_edit.partial_image","b64_json":"partial"}\r\n\r\n'
  const frame =
    'event: image_edit.completed\r\ndata: ' +
    JSON.stringify({ b64_json: 'final-image', usage }) +
    '\r\n\r\n'
  const send = (s: string) => async () =>
    new Response(
      new ReadableStream({
        start(c) {
          for (const ch of s) c.enqueue(Buffer.from(ch))
          c.close()
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  const response = await studio(post('studio?op=edit', form), env, send(preview + frame), store)
  assert.equal(await response.text(), preview + frame)
  const cut = await studio(post('studio?op=edit', form), env, send(preview), store)
  await cut.body!.cancel()
  const rejected = await studio(
    post('studio?op=generate', input),
    env,
    async () => Response.json({ error: { message: 'secret refusal' } }, { status: 400 }),
    store,
  )
  assert.equal(rejected.status, 400)
  const lost = await studio(post('studio?op=generate', input), env, noNetwork, store)
  assert.equal(lost.status, 502)
  const { events } = await report()
  const edit = events.find((r: any) => r.state === 'ok')
  assert.equal(edit.action, 'edit')
  assert.equal(edit.images, 1)
  assert.equal(edit.tokens, 70)
  assert.equal(events.filter((r: any) => r.state === 'failed').length, 1)
  assert.equal(events.filter((r: any) => r.state === 'unknown').length, 2)
  assert.doesNotMatch(JSON.stringify(events), /partial|final-image|secret refusal|reference/)
})

test('Responses image tool and text usage are distinct and do not price text as images', async () => {
  const { store, report } = fixture()
  const body = {
    model: 'gpt-5.4-mini',
    store: false,
    instructions: 'image',
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'private-text' }] }],
  }
  const reply = { type: 'message', content: [{ type: 'output_text', text: 'private-reply' }] }
  const send = (b: object, r: object) =>
    studio(
      post('studio?op=chat', b),
      env,
      async () => Response.json({ usage: { input_tokens: 7, output_tokens: 3, total_tokens: 10 }, ...r }),
      store,
    )
  await (await send(body, { output: [reply] })).json()
  const tools = {
    ...body,
    max_tool_calls: 1,
    tool_choice: { type: 'image_generation' },
    tools: [{ type: 'image_generation', action: 'auto', ...image }],
  }
  await (
    await send(tools, {
      output: [reply, { type: 'image_generation_call', result: 'secret-result', usage }],
      tool_usage: { image_gen: usage },
    })
  ).json()
  const { events } = await report()
  const main = events.find((r: any) => r.action === 'assist')
  assert.equal(main.images, 0)
  assert.equal(main.tokens, 10)
  assert.equal(main.cost, undefined)
  const chat = events.find((r: any) => r.action === 'chat')
  assert.equal(chat.tokens, 80)
  assert.equal(chat.cost, 0.001645)
  assert.equal(chat.images, 1)
  assert.doesNotMatch(JSON.stringify(events), /secret-result|private-text|private-reply/)
})

test('background charges are recorded from the winning claim only, never from replay, polling or download', async () => {
  const { store, report } = fixture()
  const id = crypto.randomUUID()
  const headers = {
    'x-image-ticket': '1'.repeat(64),
    'x-client-request-id': id,
    'user-agent': 'Mozilla/5.0 (Linux; Android 15) Chrome/100',
    'x-vercel-forwarded-for': '2001:db8:abcd:ef12::87',
    'x-vercel-ip-country': 'CN',
    'x-vercel-ip-country-region': 'ZJ',
    'x-vercel-ip-city': 'Hangzhou',
  }
  const request = (op: string) => jobs(post('jobs?op=' + op, input, headers), env, store)
  for (let i = 0; i < 2; i++) assert.equal((await request('generate')).status, 202)
  const msg = store.messages.find((m: any) => m.message.task === 'run').message
  assert.equal((await report()).events.length, 0)
  let calls = 0
  const worker = () =>
    consume(msg, env, store, async (_: string, init: RequestInit) => {
      calls++
      assert.deepEqual(JSON.parse(init.body as string), input)
      return Response.json({ data: [{ b64_json: 'private-result' }], usage })
    })
  await Promise.allSettled([worker(), worker()])
  await worker()
  for (const op of ['status', 'result', 'result', 'ack', 'ack'])
    assert.equal((await request(op)).status, 200)
  const { events } = await report()
  assert.equal(calls, 1)
  assert.equal(events.length, 1)
  assert.equal(events[0].background, true)
  assert.equal(events[0].images, 1)
  assert.equal(events[0].device, 'Android · Chrome')
  assert.equal(events[0].network, '2001:db8:abcd:ef12::87')
  assert.equal(events[0].region, 'ZJ')
  assert.equal(events[0].city, 'Hangzhou')
  assert.equal(events[0].tokens, 70)
  assert(!JSON.stringify(events).includes(id))
  assert.doesNotMatch(JSON.stringify(events), /private-|mock-key|private-session-id/)
  assert.doesNotMatch(JSON.stringify(msg), /Chrome|prompt|device|2001:db8|Hangzhou|city|region/)
})

test('concurrent updates preserve events, expire old entries, cap the log and isolate owners', async () => {
  const { store, report } = fixture()
  const client = source(get('auth'), cfg)
  for (let i = 0; i < 12; i++) record(cfg, client, 'visit', store)
  const data = await report()
  assert.equal(data.events.length, 12)
  const [key, blob] = Array.from(store.rows)[0] as any
  assert.equal(blob.days, 30)
  const now = Date.now()
  const expired = { at: now - 31 * 86400000, action: 'expired' }
  blob.data = JSON.stringify([
    expired,
    ...Array.from({ length: 1010 }, (_, i) => ({ at: now - i - 1, action: 'visit' })),
  ])
  record(cfg, client, 'login', store)
  const capped = await report()
  assert.equal(capped.events.length, 1000)
  assert.equal(capped.events[0].action, 'login')
  assert(!store.rows.get(key).data.includes('expired'))
  const other = { ...env, VERCEL_PROJECT_ID: 'other-project' }
  assert.equal((await (await analytics(get('analytics', cookie()), other, store)).json()).events.length, 0)
})

test('analytics outages cannot block login, erase unreadable history or resubmit a paid request', async () => {
  const { store, report } = fixture()
  const warnings: string[] = []
  const warn = console.warn
  console.warn = (msg) => warnings.push(msg)
  try {
    const broken = {
      ...store,
      read: async () => {
        throw Error('secret storage error')
      },
    }
    const authResult = await auth(
      post('auth?op=login', { password: env.ACCESS_PASSWORD }),
      env,
      noNetwork,
      broken,
    )
    assert.equal(authResult.status, 200)
    let calls = 0
    const result = await studio(
      post('studio?op=generate', input),
      env,
      async () => {
        calls++
        return Response.json({ data: [{ b64_json: 'intact' }] })
      },
      broken,
    )
    assert.equal((await result.json()).data[0].b64_json, 'intact')
    assert.equal(calls, 1)
    assert.equal((await report()).events.length, 0)
    assert.deepEqual(warnings, ['Activity write failed [read other]', 'Activity write failed [read other]'])
  } finally {
    console.warn = warn
  }
})

test('storage failures identify the operation without disclosing visitor or provider data', async () => {
  const { store, report } = fixture()
  const warnings: string[] = []
  const warn = console.warn
  console.warn = (...args) => warnings.push(args.join(' '))
  try {
    const client = source(get('auth', '', { 'x-real-ip': '203.0.113.72' }), cfg)
    const broken = {
      ...store,
      write: async () => {
        throw Error('Access denied for private token and 203.0.113.72')
      },
    }
    record(cfg, client, 'visit', broken)
    assert.equal((await report()).events.length, 0)
    record(cfg, client, 'visit', store)
    assert.equal((await report()).events.length, 1)
    record(cfg, client, 'visit', broken)
    assert.equal((await report()).events.length, 1)
    assert.deepEqual(warnings, [
      'Activity write failed [create access]',
      'Activity write failed [update access]',
    ])
  } finally {
    console.warn = warn
  }
})

test('statistics keep streaming, respect cancellation and never copy oversized metadata into the report', async () => {
  const { store, report } = fixture()
  let canceled = false
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.from('{"data":['))
    },
    cancel() {
      canceled = true
    },
  })
  const res = await studio(
    post('studio?op=generate', input),
    env,
    async () => new Response(stream, { headers: { 'content-type': 'application/json' } }),
    store,
  )
  const reader = res.body!.getReader()
  assert.equal(Buffer.from((await reader.read()).value!).toString(), '{"data":[')
  await reader.cancel()
  assert.equal(canceled, true)
  const large = { data: [{ b64_json: 'ok' }], padding: 'private words '.repeat(21000) }
  const oversized = await studio(
    post('studio?op=generate', input),
    env,
    async () => Response.json(large),
    store,
  )
  assert.equal((await oversized.json()).padding.length, large.padding.length)
  const { events } = await report()
  assert.deepEqual(
    events.map((r: any) => r.state),
    ['unknown', 'unknown'],
  )
  assert.doesNotMatch(JSON.stringify(events), /padding|private words/)
})
