import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { auth, config, signed, limited } from '../server/access.mjs'
import { studio } from '../server/studio.mjs'

const origin = 'https://studio.example.test'
const env = {
  ACCESS_PASSWORD: 'temporary test password',
  OPENAI_API_KEY: 'synthetic-fixture-only',
  OPENAI_PROJECT_ID: 'proj_test',
  OPENAI_ORG_ID: 'org_test',
}
const github = {
  GITHUB_CLIENT_ID: 'client',
  GITHUB_CLIENT_SECRET: 'only-server',
  GITHUB_USER_ID: '142',
  SITE_ORIGIN: origin,
}
const image = {
  model: 'gpt-image-2.6-sunburst',
  quality: 'max',
  complexity: 'medium',
  background: 'auto',
  size: '3840x2160',
  output_format: 'png',
  prompt: 'water lily',
  n: 1,
}
const marker = { origin, 'x-image-webui': '1' }
const json = { ...marker, 'content-type': 'application/json' }
const noExternal = () => {
  throw Error('No network in these tests')
}
const get = (action = '', cookie = '') =>
  new Request(origin + '/api/auth' + (action ? '?op=' + action : ''), { headers: { cookie } })
function post(path: string, body: unknown, cookie = '', overrides: Record<string, string> = {}) {
  const file = body instanceof FormData || body instanceof Uint8Array
  return new Request(origin + '/api/' + path, {
    method: 'POST',
    headers: { ...(file ? marker : json), cookie, ...overrides },
    body: file ? body : JSON.stringify(body),
  })
}
function loginRequest(password = env.ACCESS_PASSWORD) {
  return post('auth?op=login', { password }, '', { 'x-real-ip': crypto.randomUUID() })
}
async function session() {
  const res = await auth(loginRequest(), env, noExternal)
  assert.equal(res.status, 200)
  return res.headers.get('set-cookie')!.split(';')[0]
}
const request = (action: string, body: unknown, cookie = '', headers: Record<string, string> = {}) =>
  post('studio?op=' + action, body, cookie, headers)

test('all paid endpoints and upload operations require a server session before processing input', async () => {
  let count = 0
  for (const op of ['models', 'generate', 'edit', 'chat', 'upload', 'release']) {
    const res = await studio(request(op, {}, 'image-session=bad'), env, () => {
      count++
    })
    assert.equal(res.status, 401)
    assert.equal((await res.json()).error.code, 'login_required')
    assert.match(res.headers.get('cache-control')!, /no-store/)
  }
  assert.equal(count, 0)
  assert.equal((await studio(get(), env, noExternal)).status, 405)
  for (const cfg of [
    {},
    { ACCESS_PASSWORD: 'short' },
    { ALLOW_PUBLIC_ACCESS: 'yes' },
    { ...env, ALLOW_PUBLIC_ACCESS: 'true' },
    { GITHUB_USER_ID: '1' },
    { ...github, GITHUB_USER_ID: 'anybody' },
    { ...github, SITE_ORIGIN: 'http://insecure.example' },
  ]) {
    const data = await (await auth(get(), cfg, noExternal)).json()
    assert.equal(data.authenticated, false)
    assert.equal(data.configured, false)
  }
})

test('password sign-in accepts eight Han characters, counts code points and preserves exact input', async () => {
  for (const value of [
    '测试口令仅供验证',
    '测试口令仅供验证!',
    '𠀀'.repeat(8),
    '𠀀'.repeat(256),
    '文'.repeat(256),
    'a'.repeat(12),
    ' 测试口令仅供验证 ',
    '密'.repeat(7) + 'abcde',
  ]) {
    const cfg = { ...env, ...github, ACCESS_PASSWORD: value }
    const status = await (await auth(get(), cfg, noExternal)).json()
    assert.equal(status.password, true)
    assert.equal(status.github, true)
    assert.equal(status.setupIssue, undefined)
    const res = await auth(loginRequest(value), cfg, noExternal)
    assert.equal(res.status, 200)
    assert.equal((await res.json()).method, 'password')
    const wrong = value === value.trim() ? value + '错' : value.trim()
    assert.equal((await auth(loginRequest(wrong), cfg, noExternal)).status, 401)
  }
})

test('Han passwords count punctuation and fullwidth symbols without changing the submitted text', async () => {
  for (const [value, alternate] of [
    ['本地登录测试！？', '本地登录测试!?'],
    ['「测试专用口令」', '『测试专用口令』'],
    ['测试用，口令。甲', '测试用,口令.甲'],
    ['全角符号测试～＋', '全角符号测试~+'],
    ['𠀀'.repeat(7) + '！', '𠀀'.repeat(7) + '!'],
  ]) {
    for (const other of [{}, github]) {
      const cfg = { ...env, ...other, ACCESS_PASSWORD: value }
      const state = await (await auth(get(), cfg, noExternal)).json()
      assert.equal(state.password, true)
      assert.equal(state.setupIssue, undefined)
      assert.equal((await auth(loginRequest(alternate), cfg, noExternal)).status, 401)
      assert.equal((await auth(loginRequest(value), cfg, noExternal)).status, 200)
    }
  }
})

test('a disabled password is never accepted or treated as a public opt-in, even if GitHub works', async () => {
  for (const value of [
    '密'.repeat(7),
    '中文口令短！？',
    '！'.repeat(8),
    '密'.repeat(7) + '　',
    '密'.repeat(7) + '９',
    '𠀀'.repeat(7),
    '密'.repeat(7) + 'abcd',
    'a'.repeat(11) + ' ',
    ' '.repeat(12),
    '😀'.repeat(6),
    '文'.repeat(257),
    '𠀀'.repeat(257),
  ]) {
    const cfg = { ...env, ACCESS_PASSWORD: value }
    for (const withGitHub of [false, true]) {
      const opts = withGitHub ? { ...cfg, ...github } : cfg
      const status = await (await auth(get(), opts, noExternal)).json()
      assert.equal(status.setupIssue, 'password_length')
      assert.equal(status.configured, withGitHub)
      assert.equal(status.password, false)
      assert.equal(status.github, withGitHub)
      assert.equal(status.authenticated, false)
      assert(!JSON.stringify(status).includes(value))
      assert.equal((await auth(loginRequest(value), opts, noExternal)).status, 403)
      assert.equal((await auth(get('github'), opts, noExternal)).status, withGitHub ? 303 : 405)
      assert.equal((await studio(request('generate', image), opts, noExternal)).status, 401)
    }
    const conflict = { ...cfg, ALLOW_PUBLIC_ACCESS: 'true' }
    const state = await (await auth(get(), conflict, noExternal)).json()
    assert.equal(state.configured, false)
    assert.equal(state.setupIssue, 'conflict')
    assert.equal((await studio(request('generate', image), conflict, noExternal)).status, 401)
  }
})

test('private login methods validate independently and never accept API keys as passwords', async () => {
  for (const value of [
    ' sk-1234567890123',
    env.OPENAI_API_KEY,
    ' ' + env.OPENAI_API_KEY,
    env.ACCESS_PASSWORD + '\n',
  ]) {
    const cfg = { ...env, ...github, ACCESS_PASSWORD: value }
    const state = await (await auth(get(), cfg, noExternal)).json()
    assert.equal(state.setupIssue, 'password_invalid')
    assert.equal(state.github, true)
    assert.equal(state.password, false)
    assert.equal((await auth(loginRequest(value), cfg, noExternal)).status, 403)
  }
  const partial = { ...env, GITHUB_USER_ID: '1234' }
  const state = await (await auth(get(), partial, noExternal)).json()
  assert.equal(state.setupIssue, 'github')
  assert.equal(state.github, false)
  assert.equal(state.password, true)
  assert.equal((await auth(get('github'), partial, noExternal)).status, 403)
  assert.equal((await auth(loginRequest(), partial, noExternal)).status, 200)
  const cookie = await session()
  const changed = { ...env, ...github, ACCESS_PASSWORD: '太短' }
  assert.equal((await (await auth(get('', cookie), changed, noExternal)).json()).authenticated, false)
})

test('password, signed secure cookie, expiration, credential rotation, origin binding and logout', async () => {
  const status = await (await auth(get(), env, noExternal)).json()
  assert.deepEqual(status, { configured: true, password: true, github: false, authenticated: false })
  assert.equal((await auth(loginRequest('wrong'), env, noExternal)).status, 401)
  const res = await auth(loginRequest(), env, noExternal)
  const header = res.headers.get('set-cookie')!
  assert.match(
    header,
    /^__Host-image-session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200; Secure/,
  )
  const cookie = header.split(';')[0]
  const body = await res.json()
  assert.equal(body.method, 'password')
  assert.equal(body.authenticated, true)
  for (const value of Object.values(env))
    assert(!JSON.stringify(body).includes(value) && !header.includes(value))
  assert.equal((await (await auth(get('', cookie), env, noExternal)).json()).scope, body.scope)
  for (const alt of [
    { ...env, OPENAI_API_KEY: 'test2' },
    { ...env, ACCESS_PASSWORD: 'new-long-password' },
    { ...env, SESSION_VERSION: '2' },
  ]) {
    assert.equal((await (await auth(get('', cookie), alt, noExternal)).json()).authenticated, false)
  }
  const expired =
    '__Host-image-session=' + signed({ method: 'password' }, config(get(), env), -1, 'session')
  for (const invalid of [expired, cookie + 'x', cookie + '; ' + cookie]) {
    assert.equal((await studio(request('generate', image, invalid), env, noExternal)).status, 401)
  }
  const elsewhere = new Request('https://another.example/api/auth', { headers: { cookie } })
  assert.equal((await (await auth(elsewhere, env, noExternal)).json()).authenticated, false)
  const logout = await auth(post('auth?op=logout', {}, cookie), env, noExternal)
  assert.match(logout.headers.get('set-cookie')!, /Max-Age=0/)
})

test('origin, browser marker and fetch metadata protect login and paid requests', async () => {
  const cookie = await session()
  for (const h of [
    { origin: 'https://other.example' },
    { origin: 'null' },
    { 'x-image-webui': '0' },
    { 'sec-fetch-site': 'cross-site' },
  ]) {
    assert.equal(
      (await auth(post('auth?op=login', { password: env.ACCESS_PASSWORD }, '', h), env, noExternal)).status,
      403,
    )
    assert.equal((await studio(request('generate', image, cookie, h), env, noExternal)).status, 403)
  }
  assert.equal(
    (await studio(request('generate', image, cookie, { authorization: 'Bearer ignored' }), env, noExternal))
      .status,
    403,
  )
  const req = loginRequest()
  assert(!limited(req, 'test', 1, 10, 1))
  assert.equal(limited(req, 'test', 1, 10, 5)?.status, 429)
  assert(!limited(req, 'test', 1, 10, 12))
})

test('local continuation uses a stable non-secret server project scope', () => {
  const a = config(get(), env).scope
  assert.equal(a, config(get(), { ...env, ACCESS_PASSWORD: 'a-new-long-password' }).scope)
  assert.notEqual(a, config(get(), { ...env, OPENAI_PROJECT_ID: 'proj_other' }).scope)
  assert.notEqual(a, config(get(), { ...env, OPENAI_API_KEY: 'another-test' }).scope)
  assert(!a.includes(env.OPENAI_API_KEY))
})

test('GitHub PKCE is bound to the browser and only the configured numeric user ID can sign in', async () => {
  const cfg = { ...env, ...github, ACCESS_PASSWORD: '测试短密码' }
  const first = await auth(get('github'), cfg, noExternal)
  const url = new URL(first.headers.get('location')!)
  assert.equal(url.origin, 'https://github.com')
  assert.equal(url.searchParams.get('redirect_uri'), origin + '/api/auth?op=callback')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  const state = url.searchParams.get('state')!
  const cookie = first.headers.get('set-cookie')!.split(';')[0]
  const valid = 'callback&code=test-code&state=' + state
  let received = 0
  let user = 42
  const provider = async (to: string, init: RequestInit) => {
    received++
    assert.equal(init.redirect, 'error')
    if (to === 'https://github.com/login/oauth/access_token') {
      const data = init.body as URLSearchParams
      assert.equal(data.get('client_secret'), github.GITHUB_CLIENT_SECRET)
      assert.equal(
        createHash('sha256').update(data.get('code_verifier')!).digest('base64url'),
        url.searchParams.get('code_challenge'),
      )
      return Response.json({ access_token: 'mock-oauth' })
    }
    assert.equal(to, 'https://api.github.com/user')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer mock-oauth')
    return Response.json({ login: 'same-name', id: user })
  }
  for (const bad of [get(valid), get(valid + 'x', cookie)]) {
    const res = await auth(bad, cfg, provider)
    assert.equal(res.headers.get('location'), '/?auth=denied')
    assert(!res.headers.get('set-cookie')!.includes('image-session'))
  }
  assert.equal(received, 0)
  assert.equal((await auth(get(valid, cookie), cfg, provider)).headers.get('location'), '/?auth=denied')
  user = 142
  const res = await auth(get(valid, cookie), cfg, provider)
  assert.equal(received, 4)
  assert.equal(res.headers.get('location'), '/')
  const cookies = res.headers.getSetCookie()
  assert.equal(cookies.length, 2)
  assert(!cookies.join().includes('mock-oauth'))
  const account = await (await auth(get('', cookies[1].split(';')[0]), cfg, noExternal)).json()
  assert.equal(account.method, 'github')
})

test('only server credentials and fixed API targets are used, with a bounded model list', async () => {
  const cookie = await session()
  const dest: string[] = []
  const provider = async (to: string, init: RequestInit) => {
    dest.push(to)
    const h = new Headers(init.headers)
    assert.equal(h.get('authorization'), 'Bearer ' + env.OPENAI_API_KEY)
    assert.equal(h.get('openai-project'), env.OPENAI_PROJECT_ID)
    assert.equal(h.get('openai-organization'), env.OPENAI_ORG_ID)
    assert(!h.has('cookie') && !h.has('origin') && !h.has('referer'))
    assert.equal(init.redirect, 'error')
    if (to.endsWith('/models')) {
      assert.equal(init.method, 'GET')
      return Response.json({ data: [{ id: image.model }, { id: 'unrelated-private' }] })
    }
    assert.equal(init.method, 'POST')
    assert.deepEqual(JSON.parse(String(init.body)), image)
    return Response.json(
      { data: [] },
      { headers: { 'x-request-id': 'req_123', 'set-cookie': 'unexpected=1' } },
    )
  }
  const models = await studio(request('models', {}, cookie), env, provider)
  assert.deepEqual(await models.json(), { data: [{ id: image.model }] })
  const res = await studio(
    request('generate', image, cookie, { 'openai-project': 'ignored', 'openai-organization': 'attacker' }),
    env,
    provider,
  )
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-request-id'), 'req_123')
  assert(!res.headers.has('set-cookie'))
  assert.deepEqual(dest, [
    'https://api.openai.com/v1/models',
    'https://api.openai.com/v1/images/generations',
  ])
  for (const b of [
    { model: 'arbitrary' },
    { n: 11 },
    { size: '4096x4096' },
    { api_key: 'test' },
    { store: true },
    { url: 'https://example.test' },
    { n: 2, stream: true },
  ]) {
    assert.equal(
      (await studio(request('generate', { ...image, ...b }, cookie), env, noExternal)).status,
      400,
    )
  }
  assert.equal((await studio(request('other', image, cookie), env, noExternal)).status, 400)
  assert.equal(
    (await studio(request('generate', image, cookie, { 'content-length': '4500000' }), env, noExternal))
      .status,
    413,
  )
})
test('edit accepts typed images, masks, JSON and multipart without relaying user filenames', async () => {
  const cookie = await session()
  const form = new FormData()
  for (const [k, v] of Object.entries(image)) form.append(k, String(v))
  const png = new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' })
  form.append('image[]', png, 'private-name.png')
  form.append('mask', png, 'private-mask.png')
  const res = await studio(request('edit', form, cookie), env, (url: string, init: RequestInit) => {
    assert(url.endsWith('/images/edits'))
    const body = init.body as FormData
    assert.equal(body.get('size'), image.size)
    assert(!String((body.get('image[]') as File).name).includes('private'))
    assert(body.get('mask') instanceof File)
    return Response.json({ data: [] })
  })
  assert.equal(res.status, 200)
  form.append('model', image.model)
  assert.equal((await studio(request('edit', form, cookie), env, noExternal)).status, 400)
  for (const body of [
    { images: [{ file_id: 'file-1' }], mask: { file_id: 'file-2' } },
    { images: [{ image_url: 'https://example.test/reference.jpg' }], store: true },
    { previous_request_id: 'req_abc' },
    { images: [{ file_id: 'file-1' }], encrypted_edit_state: 'opaque' },
  ]) {
    assert.equal(
      (
        await studio(request('edit', { ...image, store: false, ...body }, cookie), env, () =>
          Response.json({ data: [] }),
        )
      ).status,
      200,
    )
  }
})

test('Responses is limited to the configured main models and a single image tool or prompt assistance', async () => {
  const cookie = await session()
  const prompt = {
    model: 'gpt-5.4-mini',
    store: false,
    instructions: 'describe',
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'a blue sky' }] }],
  }
  const { prompt: _, n: __, ...settings } = image
  const chat = {
    ...prompt,
    max_tool_calls: 1,
    tools: [{ type: 'image_generation', action: 'auto', ...settings }],
    tool_choice: { type: 'image_generation' },
  }
  for (const b of [prompt, chat]) {
    const response = await studio(request('chat', b, cookie), env, (url: string, init: RequestInit) => {
      assert(url.endsWith('/responses'))
      const payload = JSON.parse(String(init.body))
      assert.equal(payload.store, false)
      if (!payload.tools) assert.equal(payload.max_output_tokens, 2048)
      return Response.json({ output: [] })
    })
    assert.equal(response.status, 200)
  }
  for (const change of [
    { store: true },
    { tools: [{ type: 'web_search' }] },
    { model: 'another-model' },
    { max_tool_calls: 2 },
    { instructions: 'image-with-previous' },
    { previous_response_id: 'resp_test' },
  ]) {
    assert.equal(
      (await studio(request('chat', { ...chat, ...change }, cookie), env, noExternal)).status,
      400,
    )
  }
})

test('public access without a key opens the workspace but rejects API calls before forwarding', async () => {
  const cfg = { ALLOW_PUBLIC_ACCESS: 'true' }
  const account = await (await auth(get(), cfg, noExternal)).json()
  assert.equal(account.method, 'public')
  assert.equal(account.authenticated, true)
  assert.equal(account.ready, false)
  for (const op of ['generate', 'edit', 'chat', 'models', 'upload', 'release']) {
    const res = await studio(request(op, image), cfg, noExternal)
    assert.equal(res.status, 503)
    assert.equal((await res.json()).error.code, 'not_configured')
  }
})

test('public access requires explicit opt-in and limits cost, storage, tools, remote IDs and model enumeration', async () => {
  const cfg = { OPENAI_API_KEY: env.OPENAI_API_KEY, ALLOW_PUBLIC_ACCESS: 'true' }
  const account = await (await auth(get(), cfg, noExternal)).json()
  assert.equal(account.method, 'public')
  const run = (op: string, b: unknown) =>
    studio(request(op, b, '', { 'x-real-ip': crypto.randomUUID() }), cfg, () => Response.json({ data: [] }))
  assert.equal((await run('generate', image)).status, 200)
  for (const b of [{ n: 2 }, { moderation: 'low' }, { output_format: 'svg', svg: { model: 'other' } }])
    assert.equal((await run('generate', { ...image, ...b })).status, 400)
  for (const op of ['models', 'release', 'upload']) assert.equal((await run(op, {})).status, 403)
  for (const b of [{ file_id: 'file-private' }, { image_url: 'https://example.test/image.png' }])
    assert.equal((await run('edit', { ...image, images: [b], store: false })).status, 400)
  const headers = { 'x-real-ip': 'test-public' }
  for (let i = 0; i < 6; i++) {
    const res = await studio(request('generate', image, '', headers), cfg, () =>
      Response.json({ data: [] }),
    )
    assert.equal(res.status, i < 5 ? 200 : 429)
  }
})

test('SSE is streamed and large JSON responses are forwarded intact, provider errors are redacted', async () => {
  const cookie = await session()
  const make = (fake: Response) => studio(request('generate', image, cookie), env, () => fake)
  const stream = new TransformStream()
  const writer = stream.writable.getWriter()
  const res = await make(
    new Response(stream.readable, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } }),
  )
  const reader = res.body!.getReader()
  const frame = new TextEncoder().encode('data: {"type":"partial"}\n\n')
  const sending = writer.write(frame)
  assert.deepEqual((await reader.read()).value, frame)
  await sending
  await writer.close()
  const result = await make(Response.json({ data: [{ b64_json: 'a'.repeat(5100000) }] }))
  assert.equal((await result.json()).data[0].b64_json.length, 5100000)
  const failure = await make(
    Response.json(
      {
        error: {
          code: 'invalid_api_key',
          message: 'key ' + env.OPENAI_API_KEY,
          param: 'sk-unsafe',
          moderation_details: { moderation_stage: 'input', other: 'private' },
        },
      },
      { status: 401, headers: { 'x-request-id': 'sk-unsafe' } },
    ),
  )
  assert.equal(failure.status, 401)
  assert(!failure.headers.has('x-request-id'))
  assert.deepEqual(await failure.json(), {
    error: { code: 'invalid_api_key', moderation_details: { moderation_stage: 'input' } },
  })
})

test('large references use session-scoped upload parts, expire after an hour and can only delete their own file', async () => {
  const a = await session(),
    b = await session()
  const headers = { 'content-type': 'image/png', 'x-image-bytes': '3500040' }
  const init = new Uint8Array(3500000)
  init.set(Buffer.from('89504e470d0a1a0a', 'hex'))
  const calls: string[] = []
  let i = 0
  const provider = async (url: string, options: RequestInit) => {
    const path = url.replace('https://api.openai.com/v1/', '')
    calls.push(path)
    if (path === 'uploads') {
      const payload = JSON.parse(String(options.body))
      assert.equal(payload.purpose, 'vision')
      assert.equal(payload.expires_after.seconds, 3600)
      return Response.json({ id: 'upload-test' })
    }
    if (path === 'uploads/upload-test/parts') {
      assert(options.body instanceof FormData)
      return Response.json({ id: 'part-' + ++i })
    }
    if (path === 'uploads/upload-test/complete') {
      assert.deepEqual(JSON.parse(String(options.body)).part_ids, ['part-1', 'part-2'])
      return Response.json({ file: { id: 'file-test' } })
    }
    assert.equal(path, 'files/file-test')
    assert.equal(options.method, 'DELETE')
    return Response.json({ deleted: true })
  }
  const start = await studio(request('upload', init, a, headers), env, provider)
  const { next } = await start.json()
  assert(next)
  const part = { ...headers, 'x-image-part': next }
  const end = new Uint8Array(40)
  assert.equal((await studio(request('upload', end, b, part), env, provider)).status, 400)
  const done = await studio(request('upload', end, a, part), env, provider)
  const { file_id, receipt } = await done.json()
  assert.equal(file_id, 'file-test')
  assert.equal((await studio(request('release', [receipt], b), env, provider)).status, 400)
  assert.equal((await studio(request('release', ['file-test'], a), env, provider)).status, 400)
  assert.equal((await studio(request('release', [receipt], a), env, provider)).status, 200)
  assert.equal(calls.length, 5)
})
