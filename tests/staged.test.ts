import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { config, signed } from '../server/access.mjs'
import { studio } from '../server/studio.mjs'
import { jobs, consume } from '../server/jobs.mjs'
import { callApi, RequestError } from '../src/api.ts'
import { prepare, release } from '../src/transport.ts'
import { memoryStore } from './store.mjs'

const origin = 'https://studio.test'
const env = {
  ACCESS_PASSWORD: 'temporary test password',
  OPENAI_API_KEY: 'local-test-only',
  BACKGROUND_JOBS: 'true',
  BLOB_STORE_ID: 'test-store',
}
const cfg = config(new Request(origin), env)
const cookie = (id: string) =>
  '__Host-image-session=' + signed({ method: 'password', id }, cfg, 3600, 'session')
const edit = {
  model: 'gpt-image-2.6-flare',
  quality: 'high',
  complexity: 'high',
  size: '3840x2160',
  n: 1,
  output_format: 'png',
  background: 'auto',
  prompt: 'fixture',
}
const png = (size: number, n: number) => {
  const bytes = new Uint8Array(size).fill(n)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10])
  return new Blob([bytes], { type: 'image/png' })
}
function form(images: Blob[]) {
  const body = new FormData()
  for (const [key, value] of Object.entries(edit)) body.append(key, String(value))
  for (const file of images) body.append('image[]', file, 'personal-filename.png')
  return body
}
function fixture(t: TestContext) {
  const store = memoryStore()
  const id = crypto.randomUUID(),
    ticket = 'a'.repeat(64)
  const headers = {
    cookie: cookie(id),
    origin,
    'x-image-webui': '1',
    'x-client-request-id': id,
    'x-image-ticket': ticket,
  }
  const calls: { url: string; body: BodyInit }[] = []
  const send = async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body! })
    return Response.json({ data: [{ b64_json: 'YQ==' }] })
  }
  const post = (route: string, body: BodyInit, extra = {}) => {
    const request = new Request(origin + route, { method: 'POST', headers: { ...headers, ...extra }, body })
    return route.startsWith('/api/jobs') ? jobs(request, env, store) : studio(request, env, send, store)
  }
  const uploads: string[] = []
  const target = Object.assign(new EventTarget(), { confirm: () => true })
  Object.assign(globalThis, { window: target })
  t.after(() => Reflect.deleteProperty(globalThis, 'window'))
  const cleanup: Promise<Response>[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    const h = new Headers(init.headers)
    assert(!h.has('authorization'))
    assert(path.startsWith('/api/studio?op='))
    if (path.endsWith('=stage')) {
      assert((init.body as ArrayBuffer).byteLength <= 3_500_000)
      uploads.push(path)
    }
    const response = post(path, init.body!, Object.fromEntries(h))
    if (path.endsWith('=release')) cleanup.push(response)
    return response
  })
  const signal = new AbortController().signal
  const client = async (body: FormData | string) => {
    const receipts: string[] = []
    const value = await prepare(body, signal, receipts, false, true, id)
    assert.equal(typeof value, 'string')
    return {
      body: String(value),
      receipts,
      extra: { 'content-type': 'application/json', 'x-image-uploads': JSON.stringify(receipts) },
    }
  }
  const run = () => consume(store.messages.find((m) => m.message.task === 'run')?.message, env, store, send)
  return { store, uploads, post, calls, client, run, id, signal, cleanup, headers }
}

test('three originals survive chunking, ordering, queue redelivery and cleanup without the Files API', async (t) => {
  const f = fixture(t)
  const photos = [png(850_000, 1), png(3_600_023, 2), png(655_033, 3)]
  const input = form(photos)
  input.append('mask', png(17, 4), 'personal-mask.png')
  const { body, extra, receipts } = await f.client(input)
  assert.equal(f.uploads.length, 5)
  assert.equal(receipts.length, 4)
  assert(!body.includes('personal-'))
  assert(!body.includes('base64'))
  assert.equal(f.store.rows.size, 5)
  assert([...f.store.rows.values()].every((x) => x.days === 1))
  assert.equal((await f.post('/api/jobs?op=edit', body, extra)).status, 202)
  assert.equal(f.calls.length, 0)
  assert(!JSON.stringify(f.store.messages).includes('fixture'))
  const deliveries = await Promise.allSettled([f.run(), f.run()])
  assert(deliveries.some((x) => x.status === 'fulfilled'))
  await f.run()
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0].url, 'https://api.openai.com/v1/images/edits')
  const result = f.calls[0].body
  assert(result instanceof FormData)
  const images = result.getAll('image[]') as File[]
  assert.equal(images.length, 3)
  for (const [index, img] of images.entries()) {
    assert(!img.name.includes('personal-'))
    assert(Buffer.from(await img.arrayBuffer()).equals(Buffer.from(await photos[index].arrayBuffer())))
  }
  assert.equal((result.get('mask') as File).size, 17)
  assert.equal(result.get('prompt'), edit.prompt)
  assert.equal(result.get('size'), edit.size)
  assert(![...f.store.rows.keys()].some((k) => k.startsWith('image-references/')))
  assert.equal((await (await f.post('/api/jobs?op=status', '')).json()).state, 'done')
})
test('foreground stored edits retain nearby URLs and restore private images as exact data URLs', async (t) => {
  const f = fixture(t)
  const file = png(3_700_102, 5)
  const data = 'data:image/png;base64,' + Buffer.from(await file.arrayBuffer()).toString('base64')
  const mixed = JSON.stringify({
    ...edit,
    store: true,
    images: [
      { file_id: 'file-existing' },
      { image_url: data },
      { image_url: 'https://example.test/ref.png' },
    ],
  })
  const { body, extra, receipts } = await f.client(mixed)
  assert.equal(f.uploads.length, 2)
  assert.equal((await f.post('/api/studio?op=edit', body, extra)).status, 200)
  assert.equal(f.calls.length, 1)
  assert(String(f.calls[0].body) === mixed)
  await release(receipts)
  assert.equal(f.store.rows.size, 0)
})

test('a receipt is scoped to its own session, image, and purpose; a missing part never starts generation', async (t) => {
  const f = fixture(t)
  const { body, extra, receipts } = await f.client(form([png(4_300_000, 3)]))
  const request = '/api/jobs?op=edit'
  for (const h of [{}, { ...extra, cookie: cookie('other') }, { ...extra, 'x-image-uploads': '["bad"]' }]) {
    assert.equal((await f.post(request, body, { 'content-type': 'application/json', ...h })).status, 400)
  }
  const invalid = JSON.parse(body)
  invalid.images[0].upload_id = 'other'
  assert.equal((await f.post(request, JSON.stringify(invalid), extra)).status, 400)
  assert.equal(
    (await f.post('/api/studio?op=release', JSON.stringify(receipts), { cookie: cookie('other') })).status,
    400,
  )
  assert.equal(f.store.rows.size, 2)
  assert.equal((await f.post(request, body, extra)).status, 202)
  await f.store.remove([...f.store.rows.keys()].find((k) => k.endsWith('/1')))
  t.mock.method(console, 'warn', () => {})
  await f.run()
  await f.run()
  const info = await (await f.post('/api/jobs?op=status', '')).json()
  assert.equal(info.failure.data.error.code, 'reference_unavailable')
  assert.equal(f.calls.length, 0)
  assert.equal(f.store.rows.size, 1)
})

test('an interrupted second image releases completed and partial originals before any paid call', async (t) => {
  const f = fixture(t)
  const save = f.store.write
  let writes = 0,
    submitted = 0
  f.store.write = async (...args) => {
    if (++writes === 4) throw Error('storage unavailable')
    return save(...args)
  }
  t.mock.method(console, 'warn', () => {})
  await assert.rejects(
    callApi({ signal: f.signal, privateUploads: true, onSubmit: () => submitted++ }, async (send) => {
      await send('images/edits', form([png(4_200_021, 1), png(3_520_000, 2), png(1024, 3)]))
      return { meta: {} }
    }),
    (err: unknown) => err instanceof RequestError && err.status === 502 && err.code === 'staging_failed',
  )
  await Promise.all(f.cleanup)
  assert.equal(submitted, 0)
  assert.equal(f.calls.length, 0)
  assert.equal(f.store.rows.size, 0)
  assert.equal(f.cleanup.length, 1)
})

test('private staging rejects public, unconfigured, unsigned, or changed requests', async (t) => {
  const f = fixture(t)
  const req = (h = {}) =>
    new Request(origin + '/api/studio?op=stage', {
      method: 'POST',
      headers: { ...f.headers, 'content-type': 'image/png', 'x-image-bytes': '31', ...h },
      body: png(31, 7),
    })
  const send = async () => {
    throw Error('No provider call')
  }
  for (const [request, conf, status] of [
    [req({ cookie: '' }), env, 401],
    [req({ origin: 'https://foreign.example' }), env, 403],
    [req({ ...f.headers, 'x-image-part': 'unsigned' }), env, 400],
    [req({ 'x-image-bytes': '44' }), env, 400],
    [req({ 'content-type': 'image/jpeg' }), env, 400],
    [req(), { ...env, BACKGROUND_JOBS: 'false' }, 503],
    [req(), { ...env, BLOB_STORE_ID: '' }, 503],
    [req(), { ...env, ALLOW_PUBLIC_ACCESS: 'true', ACCESS_PASSWORD: '' }, 403],
  ]) {
    assert.equal((await studio(request, conf, send, f.store)).status, status)
  }
  assert.equal(f.store.rows.size, 0)
  const firstHeaders = { 'content-type': 'image/png', 'x-image-bytes': '3600000' }
  const part = await f.post('/api/studio?op=stage', png(3500000, 6), firstHeaders)
  const { receipt, next } = await part.json()
  const changed = { ...firstHeaders, cookie: cookie('another'), 'x-image-part': next }
  assert.equal((await f.post('/api/studio?op=stage', png(100000, 6), changed)).status, 400)
  const body = JSON.stringify({ ...edit, store: false, images: [{ file_id: 'file-existing' }] })
  assert.equal(
    (
      await f.post('/api/jobs?op=edit', body, {
        'content-type': 'application/json',
        'x-image-uploads': JSON.stringify([receipt]),
      })
    ).status,
    400,
  )
  await release([receipt])
  assert.equal(f.store.rows.size, 0)
})

test('a rejected upload exposes only an allowlisted stage, status, parameter and request ID', async (t) => {
  const f = fixture(t)
  const warnings: string[] = []
  t.mock.method(console, 'warn', (s: string) => warnings.push(s))
  let expired = 0,
    submitted = 0
  window.addEventListener('session-expired', () => expired++)
  const clientId = crypto.randomUUID()
  const run = () =>
    callApi({ signal: f.signal, clientId, onSubmit: () => submitted++ }, async (send) => {
      await send('images/edits', form([png(4_300_123, 1)]))
      return { meta: {} }
    })
  const up = async () =>
    Response.json(
      { error: { message: 'secret-key-and-prompt', code: 'sk-secret-key', param: 'purpose' } },
      { status: 403, headers: { 'x-request-id': 'req_fixture' } },
    )
  const path = '/api/studio?op=upload'
  const proxy = async (url: string, init: RequestInit) => {
    assert.equal(url, path)
    const h = new Headers(init.headers)
    assert.equal(h.get('x-client-request-id'), clientId)
    return studio(
      new Request(origin + path, { ...init, headers: { ...f.headers, ...Object.fromEntries(h) } }),
      env,
      up,
      f.store,
    )
  }
  t.mock.method(globalThis, 'fetch', proxy)
  await assert.rejects(
    run,
    (err: unknown) =>
      err instanceof RequestError &&
      err.status === 403 &&
      err.code === 'upload_create' &&
      err.param === 'purpose' &&
      err.requestId === 'req_fixture' &&
      err.clientId === clientId &&
      !JSON.stringify(err).includes('secret') &&
      !err.message.includes('secret'),
  )
  assert.equal(expired, 0)
  assert.deepEqual(warnings, ['Reference upload failed [create 403]'])
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { code: 'login_required' } }, { status: 401 }),
  )
  await assert.rejects(
    run,
    (err: unknown) => err instanceof RequestError && err.code === 'login_required' && err.status === 401,
  )
  assert.equal(expired, 1)
  assert.equal(submitted, 0)
})

test('lightweight sites can upload individual small images with one Files request and an expiry', async (t) => {
  const f = fixture(t)
  const media = png(650_000, 4)
  const headers = { ...f.headers, 'content-type': media.type, 'x-image-bytes': String(media.size) }
  const fileRequest = new Request(origin + '/api/studio?op=upload', {
    method: 'POST',
    headers,
    body: media,
  })
  const calls: string[] = []
  const response = await studio(fileRequest, { ...env, BACKGROUND_JOBS: 'false' }, async (url, init) => {
    calls.push(url)
    assert.equal(init.body.get('purpose'), 'vision')
    assert.equal(init.body.get('expires_after[anchor]'), 'created_at')
    assert.equal(init.body.get('expires_after[seconds]'), '3600')
    assert.equal(init.body.get('file').size, media.size)
    return Response.json({ id: 'file-temporary' })
  })
  assert.equal(response.status, 200)
  const value = await response.json()
  assert.equal(value.file_id, 'file-temporary')
  assert(value.receipt)
  assert.deepEqual(calls, ['https://api.openai.com/v1/files'])
})

test('vision keeps mixed input order and sends no private references, storage paths or tokens to OpenAI', async (t) => {
  const f = fixture(t)
  const image = png(3_600_011, 8)
  const large = 'data:image/png;base64,' + Buffer.from(await image.arrayBuffer()).toString('base64')
  const content = [
    { type: 'input_text', text: 'text-only output' },
    { type: 'input_image', image_url: 'https://example.test/image.png', detail: 'auto' },
    { type: 'input_image', image_url: large, detail: 'auto' },
    { type: 'input_image', file_id: 'file-existing', detail: 'auto' },
  ]
  const draft = {
    model: 'gpt-5.4-mini',
    instructions: 'describe',
    input: [{ role: 'user', content }],
    store: false,
  }
  const { body, extra, receipts } = await f.client(JSON.stringify(draft))
  assert.equal(receipts.length, 1)
  assert.equal((await f.post('/api/studio?op=chat', body, extra)).status, 200)
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0].url, 'https://api.openai.com/v1/responses')
  const posted = String(f.calls[0].body)
  assert(
    !posted.includes('upload_id') && !posted.includes('image-references/') && !posted.includes(receipts[0]),
  )
  assert.deepEqual(JSON.parse(posted).input[0].content, content)
  await release(receipts)
  assert.equal(f.store.rows.size, 0)
})
