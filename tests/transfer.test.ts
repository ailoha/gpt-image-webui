import test from 'node:test'
import assert from 'node:assert/strict'
import { prepare, release } from '../src/transport.ts'
import { callApi } from '../src/api.ts'

const length = 4560000
const data = new Uint8Array(length)
data.set([137, 80, 78, 71, 13, 10, 26, 10])
function edit() {
  const body = new FormData()
  body.set('model', 'gpt-image-2.6-flare')
  body.set('n', '1')
  body.set('quality', 'high')
  body.append('image[]', new Blob([data], { type: 'image/png' }), 'original.png')
  return body
}
test('small inputs skip uploads, large inputs require consent before any requests or cost entries', async (t) => {
  const signal = new AbortController().signal
  const small = '{"prompt":"sample"}'
  assert.equal(await prepare(small, signal, []), small)
  let count = 0
  t.mock.method(globalThis, 'fetch', async () => {
    count++
    throw new Error()
  })
  const target = new EventTarget()
  Object.assign(target, { confirm: () => false })
  Object.assign(globalThis, { window: target })
  t.after(() => Reflect.deleteProperty(globalThis, 'window'))
  const run = (publicSite: boolean) =>
    callApi(
      {
        signal,
        publicSite,
        onSubmit: () => {
          count++
        },
      },
      async (send) => {
        await send('images/edits', edit())
        return { meta: {} }
      },
    )
  await assert.rejects(run(true), /公开站点/)
  await assert.rejects(run(false), /已取消大图/)
  assert.equal(count, 0)
})
test('the browser sends bounded parts and no keys, preserves original dimensions, and schedules cleanup even on an API failure', async (t) => {
  const target = new EventTarget()
  Object.assign(target, { confirm: () => true })
  Object.assign(globalThis, { window: target })
  t.after(() => Reflect.deleteProperty(globalThis, 'window'))
  const calls: string[] = []
  const parts: number[] = []
  let submitted = false
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const h = new Headers(init.headers)
    assert.equal(h.get('x-image-webui'), '1')
    assert(!h.has('authorization'))
    assert.equal(init.credentials, 'same-origin')
    calls.push(url)
    if (url === '/api/studio?op=upload') {
      assert.equal(submitted, false)
      assert(init.body instanceof ArrayBuffer)
      parts.push(init.body.byteLength)
      assert.equal(h.get('x-image-bytes'), String(length))
      if (parts.length === 1) return Response.json({ next: 'signed-part' })
      assert.equal(h.get('x-image-part'), 'signed-part')
      return Response.json({ file_id: 'file-image', receipt: 'signed-delete' })
    }
    if (url === '/api/studio?op=edit') {
      assert(submitted)
      assert.deepEqual(JSON.parse(String(init.body)), {
        model: 'gpt-image-2.6-flare',
        quality: 'high',
        n: 1,
        store: false,
        images: [{ file_id: 'file-image' }],
      })
      return Response.json({ error: { code: 'invalid_image' } }, { status: 400 })
    }
    assert.deepEqual(JSON.parse(String(init.body)), ['signed-delete'])
    return Response.json({ ok: true })
  })
  await assert.rejects(
    callApi(
      {
        signal: new AbortController().signal,
        onSubmit: () => {
          submitted = true
        },
      },
      async (send) => {
        await send('images/edits', edit())
        return { meta: {} }
      },
    ),
  )
  assert.deepEqual(parts, [3500000, 1060000])
  assert.deepEqual(calls, [
    '/api/studio?op=upload',
    '/api/studio?op=upload',
    '/api/studio?op=edit',
    '/api/studio?op=release',
  ])
  await release([])
})
test('large mixed and vision inputs replace only the necessary image URLs and keep existing IDs', async (t) => {
  Object.assign(globalThis, { window: { confirm: () => true } })
  t.after(() => Reflect.deleteProperty(globalThis, 'window'))
  const large = 'data:image/png;base64,' + Buffer.from(data).toString('base64')
  const body = JSON.stringify({
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: 'Try this' },
          { type: 'input_image', detail: 'auto', image_url: large },
          { type: 'input_image', detail: 'auto', file_id: 'file-existing' },
        ],
      },
    ],
  })
  const receipts: string[] = []
  let seen = 0
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(++seen === 1 ? { next: 'cursor' } : { receipt: 'token', file_id: 'file-temp' }),
  )
  const result = JSON.parse(String(await prepare(body, new AbortController().signal, receipts)))
  assert.deepEqual(receipts, ['token'])
  assert.equal(seen, 2)
  assert.deepEqual(result.input[0].content, [
    { type: 'input_text', text: 'Try this' },
    { type: 'input_image', detail: 'auto', file_id: 'file-temp' },
    { type: 'input_image', detail: 'auto', file_id: 'file-existing' },
  ])
})
