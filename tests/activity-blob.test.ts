import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { history, record } from '../server/activity.mjs'
import { jobStore } from '../server/job-store.mjs'

// Exercise @vercel/blob itself. The private download can have a weak HTTP ETag
// even though the storage API requires a strong version on the next PUT.
const cfg = { analytics: 'fixture' }
const visitor = { method: 'guest', device: 'iPhone · Safari', network: '2001:db8::90' }

function storage(t: TestContext) {
  const env = {
    // Prevent the SDK from attempting local CLI token discovery.
    VERCEL_OIDC_TOKEN: 'test-only',
    VERCEL_OIDC_TOKEN_FILE: '',
    BLOB_STORE_ID: '',
    BLOB_READ_WRITE_TOKEN: 'local_mock_store_fixture',
  }
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (previous == null) delete process.env[key]
      else process.env[key] = previous
    })
  }

  const pending: Promise<unknown>[] = []
  const store = { ...jobStore, defer: (task: Promise<unknown>) => pending.push(task) }
  const state = { weak: false, weakHead: false, beforeHead: false, afterHead: false }
  const operations: string[] = []
  const versions: (string | null)[] = []
  const rows = [{ at: Date.now() - 5000, action: 'visit', network: '203.0.113.*' }]
  let version = 1
  const tag = () => '"revision-' + version + '"'
  const concurrent = () => {
    rows.unshift({ at: Date.now(), action: 'login', network: '192.0.2.' + version++ })
  }
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    const headers = new Headers(init.headers)
    if (init.method === 'PUT') {
      operations.push('put')
      const match = headers.get('x-if-match')
      versions.push(match)
      if (match !== tag()) return Response.json({ error: { code: 'precondition_failed' } }, { status: 412 })
      rows.splice(0, rows.length, ...JSON.parse(await new Response(init.body).text()))
      version++
      return Response.json({ etag: tag() })
    }
    if (url.searchParams.has('url')) {
      operations.push('head')
      if (state.beforeHead) {
        state.beforeHead = false
        concurrent()
      }
      const etag = (state.weakHead ? 'W/' : '') + tag()
      if (state.afterHead) {
        state.afterHead = false
        concurrent()
      }
      return Response.json({ etag })
    }
    assert.equal(url.searchParams.get('cache'), '0')
    const identity = headers.get('accept-encoding') === 'identity'
    operations.push(identity ? 'identity' : 'download')
    const etag = state.weak || !identity ? 'W/"encoded-' + version + '"' : tag()
    return Response.json(rows, { headers: { etag } })
  })
  return { store, operations, state, versions, pending, rows }
}

test('a compressed analytics download is never used as an If-Match version', async (t) => {
  const { store, operations, versions, pending } = storage(t)
  assert.match((await history(cfg, store)).etag, /^W\//)
  record(cfg, visitor, 'visit', store)
  await Promise.all(pending)
  record(cfg, visitor, 'generate', store, { state: 'ok', background: true, images: 1 })
  await Promise.all(pending)
  const { events } = await history(cfg, store)
  assert.deepEqual(operations, ['download', 'identity', 'put', 'identity', 'put', 'download'])
  assert.deepEqual(versions, ['"revision-1"', '"revision-2"'])
  assert.equal(events.length, 3)
  assert.equal(events[0].images, 1)
  assert.equal(events[0].network, visitor.network)
  assert.equal(events[2].network, '203.0.113.*')
})

test('a still-weak download re-reads after head and retries conflicts without losing competing events', async (t) => {
  const { store, operations, state, versions, pending } = storage(t)
  state.weak = state.afterHead = true
  record(cfg, visitor, 'generate', store, { state: 'ok', background: true, images: 1 })
  await Promise.all(pending)
  assert.deepEqual(operations, [
    'identity',
    'head',
    'identity',
    'put',
    'identity',
    'head',
    'identity',
    'put',
  ])
  assert.deepEqual(versions, ['"revision-1"', '"revision-2"'])
  const { events } = await history(cfg, store)
  assert.equal(events.filter((e: any) => e.action === 'generate').length, 1)
  assert.deepEqual(events.map((e: any) => e.network).sort(), ['192.0.2.1', visitor.network, '203.0.113.*'])
})

test('an update before head cannot be overwritten with an older body', async (t) => {
  const { store, state, versions, pending, rows } = storage(t)
  state.weak = state.beforeHead = true
  record(cfg, visitor, 'visit', store)
  await Promise.all(pending)
  assert.deepEqual(versions, ['"revision-2"'])
  assert.equal(rows.length, 3)
  assert(rows.some((row) => row.network === '192.0.2.1'))
})

test('a weak metadata version cannot trigger an unconditional overwrite', async (t) => {
  const { store, state, versions, rows } = storage(t)
  state.weak = state.weakHead = true
  await assert.rejects(history(cfg, store, { forUpdate: true }), /Missing version/)
  assert.deepEqual(versions, [])
  assert.equal(rows.length, 1)
})
