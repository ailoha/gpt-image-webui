import assert from 'node:assert/strict'
import test from 'node:test'
import { auth, config, signed } from '../server/access.mjs'
import { jobs, consume } from '../server/jobs.mjs'
import { memoryStore } from './store.mjs'
import { readFileSync } from 'node:fs'

const origin = 'https://studio.test'
const env = {
  ACCESS_PASSWORD: 'private password for tests',
  OPENAI_API_KEY: 'test-api-secret',
  BACKGROUND_JOBS: 'true',
  BLOB_STORE_ID: 'test-blob',
}
const cfg = config(new Request(origin), env)
const settings = {
  model: 'gpt-image-2.6-flare',
  size: '3840x2160',
  quality: 'high',
  complexity: 'high',
  background: 'auto',
  output_format: 'png',
}
const input = { ...settings, prompt: 'secret-prompt', n: 1 }
function client(store = memoryStore(), scoped = env) {
  const id = crypto.randomUUID()
  const sessionId = crypto.randomUUID()
  const ticket = crypto.randomUUID().replaceAll('-', '').repeat(2)
  const cookie =
    '__Host-image-session=' + signed({ id: sessionId, method: 'password' }, cfg, 1200, 'session')
  const request = (op = 'status', body?: unknown, headers = {}) =>
    new Request(origin + '/api/jobs?op=' + op, {
      method: 'POST',
      headers: {
        origin,
        cookie,
        'x-image-webui': '1',
        'x-client-request-id': id,
        'x-image-ticket': ticket,
        'x-real-ip': id,
        ...(!(body instanceof FormData) && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body instanceof FormData ? body : JSON.stringify(body),
    })
  const ask = (op = 'status', body?: unknown, headers = {}) =>
    jobs(request(op, body, headers), scoped, store)
  const state = async () => (await (await ask()).json()).state
  const message = (kind = 'run') => store.messages.find((x) => x.message.task === kind)?.message
  return { ask, request, id, store, cookie, sessionId, ticket, message, state }
}
const success = async () =>
  Response.json({ data: [{ b64_json: 'YQ==' }] }, { headers: { 'x-request-id': 'req_job' } })
const empty = () => {
  throw Error('Unexpected network request')
}

test('deployment opts in with storage, worker trigger independent of browser cancellation', async () => {
  const deployment = JSON.parse(readFileSync('vercel.json', 'utf8'))
  assert.equal(deployment.functions['api/studio.js'].supportsCancellation, true)
  assert(!deployment.functions['api/worker.js'].supportsCancellation)
  assert.equal(deployment.functions['api/worker.js'].experimentalTriggers[0].topic, 'image-jobs')
  const { request, cookie } = client()
  for (const config of [env, { ...env, BLOB_STORE_ID: '' }, { ...env, BACKGROUND_JOBS: '' }]) {
    const status = await (
      await auth(new Request(origin + '/api/auth', { headers: { cookie } }), config, empty)
    ).json()
    assert.equal(!!status.background, config === env)
    if (config !== env)
      assert.equal((await jobs(request('generate', input), config, memoryStore())).status, 503)
    assert(!JSON.stringify(status).includes('secret'))
  }
})
test('background routes enforce same-site, authenticated and per-job capability checks', async () => {
  const c = client()
  for (const op of ['generate', 'edit', 'chat', 'status', 'result', 'ack']) {
    assert.equal((await c.ask(op, input, { cookie: '' })).status, 401)
    assert.equal((await c.ask(op, input, { origin: 'https://foreign.test' })).status, 403)
    assert.equal((await c.ask(op, input, { authorization: 'Bearer user-key' })).status, 403)
    assert.equal((await c.ask(op, input, { 'x-image-ticket': '' })).status, 400)
  }
  assert.equal((await c.ask('generate', input)).status, 202)
  for (const op of ['generate', 'status', 'result', 'ack'])
    assert.equal((await c.ask(op, input, { 'x-image-ticket': '0'.repeat(64) })).status, 404)
  const publicClient = client(memoryStore(), { ...env, ALLOW_PUBLIC_ACCESS: 'true', ACCESS_PASSWORD: '' })
  assert.equal((await publicClient.ask('generate', { ...input, n: 2 }, { cookie: '' })).status, 400)
  assert.equal((await publicClient.ask('generate', input, { cookie: '' })).status, 202)
  assert.equal(
    (await publicClient.ask('status', undefined, { cookie: '', 'x-image-ticket': c.ticket })).status,
    404,
  )
  for (const body of [
    { ...input, stream: true },
    { ...input, n: 12 },
    { ...input, model: 'other' },
    { ...input, url: 'https://other.test' },
  ])
    assert.equal((await client().ask('generate', body)).status, 400)
  assert.equal((await client().ask('chat', {})).status, 400)
  assert.equal((await client().ask('models', {})).status, 400)
  assert.equal((await client().ask('generate', input, { 'x-image-uploads': '["forged"]' })).status, 400)
})
test('simultaneous submissions, forged callbacks and parallel redeliveries spend at most once, including after ack', async () => {
  const c = client()
  const starts = await Promise.all(Array.from({ length: 8 }, () => c.ask('generate', input)))
  assert(starts.every((r) => r.status === 202))
  assert.equal(c.store.messages.length, 2)
  assert.equal(await c.state(), 'queued')
  assert(!JSON.stringify(c.store.messages).includes(input.prompt))
  assert(!JSON.stringify(c.store.messages).includes(c.ticket))
  assert(!JSON.stringify(c.store.messages).includes(env.OPENAI_API_KEY))
  const msg = c.message()
  let calls = 0
  const invoke = async (url, init) => {
    calls++
    assert.equal(url, 'https://api.openai.com/v1/images/generations')
    assert.equal(init.headers.get('x-client-request-id'), c.id)
    assert.deepEqual(JSON.parse(init.body), input)
    return success()
  }
  for (const item of [
    null,
    {},
    { ...msg, proof: 'f'.repeat(64) },
    { ...msg, task: 'expire' },
    { ...msg, origin: 'https://other.test' },
  ])
    await consume(item, env, c.store, invoke)
  assert.equal(calls, 0)
  await Promise.allSettled(Array.from({ length: 12 }, () => consume(msg, env, c.store, invoke)))
  assert.equal(calls, 1)
  assert.equal(await c.state(), 'done')
  assert(!JSON.stringify([...c.store.rows.values()]).includes(input.prompt))
  const fresh =
    '__Host-image-session=' + signed({ id: 'after-login', method: 'password' }, cfg, 500, 'session')
  const res = await c.ask('result', undefined, { cookie: fresh })
  assert.equal(res.headers.get('x-request-id'), 'req_job')
  assert.match(res.headers.get('cache-control'), /no-store/)
  assert.equal((await res.json()).data[0].b64_json, 'YQ==')
  assert.equal((await c.ask('result')).status, 200)
  assert.equal((await c.ask('ack')).status, 200)
  assert.equal((await c.ask('ack')).status, 200)
  assert.equal(c.store.rows.size, 1)
  assert.equal((await c.ask('result')).status, 409)
  await c.ask('generate', input)
  await consume(msg, env, c.store, invoke)
  assert.equal(calls, 1)
  assert.equal(await c.state(), 'saved')
})

test('compressed task metadata remains claimable once, including after duplicate delivery and acknowledgement', async () => {
  const c = client()
  const read = c.store.read
  // Private Blob downloads may get W/ ETags. They can be read, but a
  // conditional update with one of these versions always fails.
  c.store.read = async (path, options) => {
    const row = await read(path)
    if (!row) return null
    if (path.endsWith('.result')) {
      assert(!options?.forUpdate)
      return row
    }
    return options?.forUpdate ? row : { ...row, etag: 'W/"compressed"' }
  }
  const request = { ...input, prompt: '层次清晰的山水画。'.repeat(260) }
  assert.equal((await c.ask('generate', request)).status, 202)
  let calls = 0
  const invoke = async () => {
    calls++
    return success()
  }
  const run = () => consume(c.message(), env, c.store, invoke)
  const attempts = await Promise.allSettled([run(), run()])
  assert(attempts.some((a) => a.status === 'fulfilled'))
  assert.equal(calls, 1)
  assert.equal(await c.state(), 'done')
  assert.equal((await c.ask('result')).status, 200)
  assert.equal((await c.ask('ack')).status, 200)
  assert.equal(await c.state(), 'saved')
  await run()
  assert.equal(calls, 1)
})

test('do not retry paid calls on timeouts, lost results, upstream errors or unknown claim outcomes', async () => {
  for (const mode of ['network', 'http', 'result', 'claim', 'final', 'moderated']) {
    const c = client()
    await c.ask('generate', input)
    assert.equal((await c.ask('ack')).status, 409)
    let calls = 0
    const write = c.store.write
    c.store.write = async (path, data, ...args) => {
      if (mode === 'result' && path.endsWith('.result')) throw Error()
      if (mode === 'final' && String(data).includes('"state":"done"')) throw Error()
      const result = await write(path, data, ...args)
      if (mode === 'claim') throw Error('Claim response lost')
      return result
    }
    const run = () =>
      consume(c.message(), env, c.store, async () => {
        calls++
        if (mode === 'network') throw Error('Lost HTTP reply')
        if (mode === 'http') return new Response(null, { status: 502 })
        if (mode === 'moderated')
          return Response.json(
            { error: { code: 'moderation_blocked', message: input.prompt } },
            { status: 400 },
          )
        return success()
      })
    await run().catch(() => {})
    await run()
    await run()
    assert.equal(calls, mode === 'claim' ? 0 : 1)
    assert.equal(
      await c.state(),
      mode === 'moderated' ? 'failed' : ['claim', 'final'].includes(mode) ? 'running' : 'unknown',
    )
    assert(!(await (await c.ask()).text()).includes(input.prompt))
  }
})
test('a durable result survives a lost storage response or an interrupted status update', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  for (const mode of ['ack', 'status']) {
    const c = client()
    await c.ask('generate', input)
    const write = c.store.write
    c.store.write = async (path, data, ...args) => {
      if (mode === 'status' && String(data).includes('"state":"done"')) throw Error('Interrupted')
      const etag = await write(path, data, ...args)
      if (mode === 'ack' && path.endsWith('.result')) throw Error('Lost write response')
      return etag
    }
    let calls = 0
    const run = () =>
      consume(c.message(), env, c.store, async () => {
        calls++
        return success()
      })
    await run().catch(() => {})
    c.store.write = write
    if (mode === 'status') {
      assert.equal(await c.state(), 'running')
      t.mock.timers.tick(331000)
    }
    assert.equal((await c.ask('status', undefined, { 'x-image-ticket': '0'.repeat(64) })).status, 404)
    assert.equal(await c.state(), 'done')
    const result = await c.ask('result')
    if (mode === 'ack') assert.equal(result.headers.get('x-request-id'), 'req_job')
    assert.equal((await result.json()).data[0].b64_json, 'YQ==')
    await run()
    await c.ask('ack')
    assert.equal(await c.state(), 'saved')
    assert.equal(c.store.rows.size, 1)
    assert.equal(calls, 1)
  }
})

test('queue publish interruption recovers through status, stale jobs never run and 24-hour expiry removes private content', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const c = client()
  const publish = c.store.publish
  c.store.publish = async () => {
    throw Error('Interrupted')
  }
  assert.equal((await c.ask('generate', input)).status, 503)
  c.store.publish = publish
  t.mock.timers.tick(21000)
  assert.equal(await c.state(), 'queued')
  assert(c.message())
  assert(c.store.messages[0].options.delaySeconds <= 86400)
  const big = 'A'.repeat(5300000)
  await consume(c.message(), env, c.store, async () => Response.json({ data: [{ b64_json: big }] }))
  assert.equal((await (await c.ask('result')).json()).data[0].b64_json.length, big.length)
  const late = client()
  await late.ask('generate', input)
  t.mock.timers.tick(601000)
  assert.equal(await late.state(), 'unstarted')
  await consume(late.message(), env, late.store, empty)
  await assert.rejects(consume(c.message('expire'), env, c.store, empty))
  t.mock.timers.tick(86400000)
  const expired = client(c.store)
  const freshHeaders = { cookie: expired.cookie }
  assert.equal((await (await c.ask('result', undefined, freshHeaders)).json()).state, 'expired')
  await consume(c.message('expire'), env, c.store, empty)
  await consume(late.message('expire'), env, late.store, empty)
  assert.equal(c.store.rows.size, 1)
  assert(!JSON.stringify([...late.store.rows.values()]).includes('input'))
})
test('edits preserve multipart layers and large reference cleanup is constrained to signed upload receipts', async () => {
  const c = client()
  const form = new FormData()
  for (const [key, value] of Object.entries(input)) form.append(key, String(value))
  form.append('image[]', new Blob(['file'], { type: 'image/png' }), 'private.png')
  form.append('mask', new Blob(['mask'], { type: 'image/png' }), 'mask.png')
  assert.equal((await c.ask('edit', form)).status, 202)
  await consume(c.message(), env, c.store, async (url, init) => {
    assert(url.endsWith('/images/edits'))
    assert.equal(init.body.get('mask').type, 'image/png')
    assert.equal(await init.body.get('image[]').text(), 'file')
    assert.notEqual(init.body.get('image[]').name, 'private.png')
    return success()
  })
  assert.equal(await c.state(), 'done')
  const d = client()
  const receipt = signed({ file: 'file-123', id: d.sessionId }, cfg, 3600, 'remove')
  const edit = { ...input, store: false, images: [{ file_id: 'file-123' }] }
  assert.equal((await d.ask('edit', edit, { 'x-image-uploads': JSON.stringify([receipt]) })).status, 202)
  const calls = []
  await consume(d.message(), env, d.store, async (url, init) => {
    calls.push([url, init.method])
    return success()
  })
  assert.deepEqual(calls, [
    ['https://api.openai.com/v1/images/edits', 'POST'],
    ['https://api.openai.com/v1/files/file-123', 'DELETE'],
  ])
})
test('only image-tool responses enter the background worker, store stays false and there is one tool call', async () => {
  const c = client()
  const body = {
    model: 'gpt-5.4-mini',
    store: false,
    instructions: 'image',
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'hello' }] }],
  }
  assert.equal((await c.ask('chat', body)).status, 400)
  assert.equal(
    (
      await c.ask('chat', {
        ...body,
        tools: [{ ...settings, type: 'image_generation', action: 'generate' }],
        tool_choice: { type: 'image_generation' },
        max_tool_calls: 1,
      })
    ).status,
    202,
  )
  await consume(c.message(), env, c.store, async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses')
    assert.equal(JSON.parse(init.body).store, false)
    return success()
  })
  assert.equal(await c.state(), 'done')
})
