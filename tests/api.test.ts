import { strict as assert } from 'node:assert'
import test, { type TestContext } from 'node:test'
import { checkKey, estimate, generate, validate, type Settings } from '../src/api.ts'

const settings: Settings = {
  model: 'gpt-image-2.6-flare',
  quality: 'medium',
  complexity: 'high',
  size: '1024x1024',
  n: 1,
  output_format: 'png',
  output_compression: 88,
  background: 'auto',
  partial_images: 0,
  frame_count: 9,
  frame_duration_ms: 200,
}
const input = {
  settings,
  prompt: '一丛兰花',
  images: [] as File[],
  key: 'synthetic-key-for-tests',
  signal: new AbortController().signal,
  onPreview: (_blob: Blob) => {},
}
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const gif = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
const webp = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
const linked = new File([Buffer.from(png, 'base64')], 'private.png', { type: 'image/png' })
const usage = {
  input_tokens: 11,
  output_tokens: 824,
  total_tokens: 835,
  input_tokens_details: { image_tokens: 1, text_tokens: 10 },
}
const imageResult = (b64_json = png) => Response.json({ data: [{ b64_json }], usage })

// Every test intercepts fetch. Record the request to make assertions outside the error sanitizer.
function intercept(t: TestContext, reply: () => Response) {
  const seen: { url: string; init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    seen.push({ url, init })
    return reply()
  })
  return seen
}

test('custom sizes, quality and output parameters', () => {
  const valid = (changes: Partial<Settings>, text = input.prompt) =>
    validate({ ...settings, ...changes }, text, [])
  for (const size of ['auto', '1280x512', '1536x864', '2160x3840', '3840x2160', '1536x1024']) {
    assert.equal(valid({ size }), '')
  }
  for (const size of ['512x512', '1025x1024', '3840x2176', '4096x1536', '3072x720', 'foo', '0x0']) {
    assert.ok(valid({ size }))
  }
  assert.ok(valid({}, '  '))
  assert.equal(valid({}, '🌇'.repeat(32000)), '')
  assert.ok(valid({}, '花'.repeat(32001)))
  for (const n of [0, 1.2, 11, NaN]) assert.ok(valid({ n }))
  assert.ok(valid({ output_format: 'jpeg', background: 'transparent' }))
  assert.ok(valid({ output_format: 'webp', output_compression: 101 }))
  assert.ok(valid({ output_format: 'svg', n: 2 }))
  assert.ok(valid({ output_format: 'gif', frame_count: 17 }))
  assert.ok(valid({ output_format: 'gif', frame_duration_ms: 15 }))
  assert.equal(valid({ output_format: 'gif', size: '512x512' }), '')
  assert.equal(valid({ output_format: 'svg', background: 'transparent' }), '')
  assert.equal(valid({ quality: 'xhigh', n: 10 }), '')
  assert.ok(validate(settings, 'test', Array(17).fill(linked)))
  assert.ok(validate(settings, 'test', [], linked))
  assert.ok(validate(settings, 'test', [new File(['x'], 'x.svg', { type: 'image/svg+xml' })]))
})

test('2.6 output estimates match the OpenAI calculator across all qualities and orientations', () => {
  const qualities = ['low', 'medium', 'high', 'xhigh', 'max'] as const
  const costs = (size: string) => qualities.map((quality) => estimate({ ...settings, size, quality }))
  assert.deepEqual(costs('1024x1024'), [0.02472, 0.04347, 0.05268, 0.09366, 0.21072])
  assert.deepEqual(costs('1536x1024'), [0.01992, 0.03396, 0.04116, 0.07377, 0.16464])
  assert.deepEqual(costs('864x1536'), [0.01512, 0.02772, 0.03234, 0.05751, 0.12936])
  assert.deepEqual(costs('3840x2160'), [0.04677, 0.08565, 0.10008, 0.1779, 0.40026])
  assert.equal(estimate({ ...settings, partial_images: 2 }), 0.04947)
  assert.equal(estimate({ ...settings, n: 3, partial_images: 2 }), 0.13041)
  assert.equal(estimate({ ...settings, model: 'gpt-image-2.6-sunburst' }), 0.04347)
  assert.equal(estimate({ ...settings, size: 'auto' }), null)
  assert.equal(estimate({ ...settings, quality: 'auto' }), null)
  assert.equal(estimate({ ...settings, output_format: 'gif' }), null)
  assert.equal(estimate({ ...settings, output_format: 'svg' }), null)
})

test('checking a key reads the list of models once and filters unrelated model IDs', async (t) => {
  const seen = intercept(t, () => Response.json({ data: [{ id: 'unrelated' }, { id: settings.model }] }))
  assert.deepEqual(await checkKey('  ' + input.key, input.signal), [settings.model])
  assert.equal(seen.length, 1)
  const { url, init } = seen[0]
  assert.equal(url, 'https://api.openai.com/v1/models')
  assert.equal(init.method, 'GET')
  assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer ' + input.key)
  assert.equal(init.redirect, 'error')
  assert.equal(init.credentials, 'omit')
  assert.equal(init.referrerPolicy, 'no-referrer')
  assert.equal(init.cache, 'no-store')
})

test('JSON generations allowlist fields and compute a single cost for the whole request', async (t) => {
  const img = { b64_json: png }
  const seen = intercept(t, () => Response.json({ data: [img, img], usage }))
  const result = await generate({ ...input, settings: { ...settings, n: 2, partial_images: 2 } })
  const { url, init } = seen[0]
  assert.equal(url, 'https://api.openai.com/v1/images/generations')
  assert.equal(init.method, 'POST')
  assert.equal(new Headers(init.headers).get('Content-Type'), 'application/json')
  assert.deepEqual(JSON.parse(String(init.body)), {
    prompt: input.prompt,
    model: settings.model,
    quality: settings.quality,
    size: settings.size,
    complexity: settings.complexity,
    n: 2,
    background: 'auto',
    output_format: 'png',
  })
  assert.deepEqual(
    result.files.map((f) => f.type),
    ['image/png', 'image/png'],
  )
  assert.equal(result.cost, 0.024778)
})

test('edits use multipart files in order with a separate markup layer and generic filenames', async (t) => {
  const seen = intercept(t, () => imageResult(webp))
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async () => ({ width: 1, height: 1, close() {} }),
  })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'createImageBitmap')
  })
  const result = await generate({
    ...input,
    images: [linked, linked],
    markup: linked,
    settings: { ...settings, output_format: 'webp', output_compression: 0 },
  })
  const { url, init } = seen[0]
  assert.equal(url, 'https://api.openai.com/v1/images/edits')
  assert.equal(new Headers(init.headers).has('Content-Type'), false)
  const form = init.body as FormData
  assert.deepEqual(
    form.getAll('image[]').map((f) => (f as File).name),
    ['reference-1.png', 'reference-2.png'],
  )
  assert.equal((form.get('markup') as File).name, 'markup.png')
  assert.equal(form.get('output_compression'), '0')
  assert.equal(form.has('store'), false)
  assert.equal(result.files[0].type, 'image/webp')
})

test('GIF and SVG omit incompatible fields and skip cost estimation', async (t) => {
  const svg = btoa('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>')
  const seen = intercept(t, () => imageResult(seen.length === 1 ? gif : svg))
  for (const output_format of ['gif', 'svg'] as const) {
    const result = await generate({ ...input, settings: { ...settings, output_format, partial_images: 3 } })
    assert.equal(result.files[0].type, output_format === 'gif' ? 'image/gif' : 'image/svg+xml')
    assert.equal(result.cost, undefined)
    const params = JSON.parse(String(seen.at(-1)?.init.body))
    for (const name of ['stream', 'partial_images', 'output_compression'])
      assert.equal(name in params, false)
    assert.equal(params.frame_count, output_format === 'gif' ? 9 : undefined)
    assert.equal(params.frame_duration_ms, output_format === 'gif' ? 200 : undefined)
  }
})

function events(data: string) {
  const bytes = new TextEncoder().encode(data)
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7))
        controller.close()
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream;charset=utf-8' } },
  )
}

for (const type of ['image_generation', 'image_edit']) {
  test(
    type + ' handles fragmented SSE, event names, previews and final image without trailing newline',
    async (t) => {
      const seen = intercept(t, () =>
        events(
          ': 心跳\r\n\r\nevent: ' +
            type +
            '.partial_image\r\ndata: ' +
            JSON.stringify({ b64_json: png }) +
            '\r\n\r\ndata: ' +
            JSON.stringify({ type: type + '.completed', b64_json: png, usage }),
        ),
      )
      const previews: Blob[] = []
      const result = await generate({
        ...input,
        images: type === 'image_edit' ? [linked] : [],
        settings: { ...settings, partial_images: 3 },
        onPreview: (blob) => previews.push(blob),
      })
      assert.equal(seen.length, 1)
      assert.deepEqual(
        previews.map((f) => f.type),
        ['image/png'],
      )
      assert.equal(result.files[0].type, 'image/png')
      assert.equal(result.cost, undefined)
    },
  )
}

test('an interrupted stream never promotes a preview to a completed image', async (t) => {
  intercept(t, () =>
    events('data: ' + JSON.stringify({ type: 'image_generation.partial_image', b64_json: png }) + '\n\n'),
  )
  await assert.rejects(generate({ ...input, settings: { ...settings, partial_images: 1 } }), /最终图片/)
})

test('network failures, API errors, and bad image data never echo upstream text or trigger retries', async (t) => {
  const secret = input.key + input.prompt
  const seen = intercept(t, () => {
    if (seen.length === 1)
      return Response.json({ error: { code: 'insufficient_quota', message: secret } }, { status: 429 })
    if (seen.length === 2) return new Response(secret, { status: 401 })
    if (seen.length === 3) return imageResult(gif)
    if (seen.length === 4) return imageResult(btoa('<script>alert(0)</script>'))
    if (seen.length === 5)
      return Response.json(
        { error: { code: 'credit_balance_exhausted', message: secret } },
        { status: 429 },
      )
    if (seen.length === 6)
      return Response.json({ error: { code: 'rate_limit_exceeded', message: secret } }, { status: 429 })
    throw new Error(secret)
  })
  for (const pattern of [/额度不足/, /API Key/, /格式异常/, /格式异常/, /额度不足/, /频繁/, /网络/]) {
    const count = seen.length
    await assert.rejects(generate(input), (err: Error) => {
      assert.doesNotMatch(err.message, /synthetic|兰花/)
      return pattern.test(err.message)
    })
    assert.equal(seen.length, count + 1)
  }
})

test('no requests for cancelled, invalid or mislabeled inputs', async (t) => {
  const seen = intercept(t, () => imageResult())
  await assert.rejects(generate({ ...input, signal: AbortSignal.abort() }), { name: 'AbortError' })
  await assert.rejects(generate({ ...input, key: '  ' }), /API Key/)
  await assert.rejects(generate({ ...input, prompt: '' }), /画面/)
  const fake = new File(['<html>'], 'fake.png', { type: 'image/png' })
  await assert.rejects(generate({ ...input, images: [fake] }), /识别/)
  assert.equal(seen.length, 0)
})

test('JPEG accepts compression while incomplete usage suppresses the cost', async (t) => {
  const seen = intercept(t, () =>
    Response.json({
      data: [{ b64_json: '/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==' }],
      usage: { output_tokens: 824 },
    }),
  )
  const response = await generate({ ...input, settings: { ...settings, output_format: 'jpeg' } })
  assert.equal(response.files[0].type, 'image/jpeg')
  assert.equal(response.cost, undefined)
  assert.equal(JSON.parse(String(seen[0].init.body)).output_compression, settings.output_compression)
})

test('a moderation error carried by a successful SSE response stays an error', async (t) => {
  const seen = intercept(t, () =>
    events('event: error\n' + 'data: {"code":"moderation_blocked","message":"sensitive"}\n\n'),
  )
  await assert.rejects(generate({ ...input, settings: { ...settings, partial_images: 1 } }), /安全检查/)
  assert.equal(seen.length, 1)
})

test('SVG model selection is opt-in and follows JSON and multipart shapes', async (t) => {
  const seen = intercept(t, () => imageResult(btoa('<svg xmlns="http://www.w3.org/2000/svg"></svg>')))
  const options = { ...settings, output_format: 'svg' as const, svg_model: 'test-author-id' }
  await generate({ ...input, settings: options })
  await generate({ ...input, settings: options, images: [linked] })
  await generate({ ...input, settings: { ...options, svg_model: '' } })
  assert.deepEqual(JSON.parse(String(seen[0].init.body)).svg, { model: 'test-author-id' })
  assert.equal((seen[1].init.body as FormData).get('svg[model]'), 'test-author-id')
  assert.equal('svg' in JSON.parse(String(seen[2].init.body)), false)
})

test('Flare and Sunburst send maximum dimensions to generations and edits without changing quality', async (t) => {
  const seen = intercept(t, () => imageResult())
  for (const model of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const) {
    for (const size of ['3840x2160', '2160x3840', '2880x2880', '3504x2336']) {
      const options = { ...input, settings: { ...settings, model, size, quality: 'low' as const } }
      await generate(options)
      const json = JSON.parse(String(seen.at(-1)?.init.body))
      assert.deepEqual([json.size, json.model, json.quality], [size, model, 'low'])
      await generate({ ...options, images: [linked] })
      const form = seen.at(-1)?.init.body as FormData
      assert.deepEqual([form.get('size'), form.get('model'), form.get('quality')], [size, model, 'low'])
    }
  }
  assert.equal(seen.length, 16)
})
