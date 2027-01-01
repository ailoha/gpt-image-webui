import { record } from './activity.mjs'
import { renderingCost } from '../src/pricing.mjs'

// Only take fields that passed the server's model and resolution allowlists.
export function requestStats(op, input, background) {
  const tool = input.tools?.[0]
  const image = tool ?? input
  const field = (name) => (image instanceof FormData ? image.get(name) : image[name])
  return {
    action: op === 'chat' && !tool ? 'assist' : op,
    model: field('model'),
    size: field('size'),
    background,
  }
}

const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : undefined)
function tokens(u) {
  if (count(u?.total_tokens) !== undefined) return u.total_tokens
  if (count(u?.input_tokens) !== undefined && count(u?.output_tokens) !== undefined)
    return u.input_tokens + u.output_tokens
}

function result(data, action) {
  if (data.error || data.status === 'failed') return { state: 'failed' }
  const chat = action === 'chat' || action === 'assist'
  const calls = chat
    ? data.output.filter((c) => c.type === 'image_generation_call' && !c.error && c.status !== 'failed')
    : []
  const images = chat
    ? calls.filter((c) => typeof c.result === 'string' && c.result).length
    : data.data.filter((c) => typeof c?.b64_json === 'string' && c.b64_json).length
  const imageUsage = chat ? (data.tool_usage?.image_gen ?? calls[0]?.usage) : data.usage
  const auxiliary = chat ? data.usage : undefined
  const svg = data.svg_usage ?? calls[0]?.svg_usage
  const counts = [tokens(imageUsage), tokens(auxiliary), tokens(svg)].filter((n) => n !== undefined)
  const cost = images ? renderingCost(imageUsage) : undefined
  return {
    state:
      images ||
      (action === 'assist' &&
        data.output.some((m) => m.content?.some((c) => c.type === 'output_text' && c.text)))
        ? 'ok'
        : 'failed',
    images,
    tokens: counts.length ? counts.reduce((a, b) => a + b) : undefined,
    cost: Number.isFinite(cost) && cost >= 0 ? cost : undefined,
  }
}

function responseStats(text, stream, action) {
  if (!stream) return result(JSON.parse(text), action)
  // An SSE client may stop reading immediately after the completed event.
  for (const frame of text.split(/\r?\n\r?\n|\r\r/)) {
    const lines = frame.split(/\r\n|[\n\r]/)
    const raw = lines
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n')
    if (!raw || raw === '[DONE]') continue
    const item = JSON.parse(raw)
    const type =
      item.type ??
      lines
        .find((l) => l.startsWith('event:'))
        ?.slice(6)
        .trim()
    if (item.error || type === 'error' || type?.endsWith('.failed')) return { state: 'failed' }
    if (type === (action === 'edit' ? 'image_edit.completed' : 'image_generation.completed'))
      return result({ ...item, data: [item] }, action)
  }
  return { state: 'unknown' }
}

// Keep the original chunks, backpressure and cancellation. Reduce long base64
// runs across chunk boundaries and cap the metadata copy independently of image
// size. Never log the response, the request body or a provider error string.
export function measure(res, cfg, client, stats, store) {
  if (!cfg.analytics || !client || !stats) return res
  const { action, ...fields } = stats
  if (!res.ok || !res.body) {
    record(cfg, client, action, store, { ...fields, state: res.status >= 500 ? 'unknown' : 'failed' })
    return res
  }
  // Register the deferred work inside the request handler, before returning
  // the first byte. The SDK can then finish the write after the response.
  const completion = Promise.withResolvers()
  record(cfg, client, action, store, completion.promise)
  const reader = res.body.getReader()
  const stream = res.headers.get('content-type') === 'text/event-stream'
  const decoder = new TextDecoder()
  let compact = '',
    finished = false
  function finish() {
    if (finished) return
    finished = true
    let usage = { state: 'unknown' }
    try {
      if (compact) usage = responseStats(compact + decoder.decode(), stream, action)
    } catch {
      /* An interrupted stream is not a confirmed result. */
    }
    completion.resolve({ ...fields, ...usage })
  }
  function inspect(value) {
    if (compact === null) return
    try {
      for (let i = 0; i < value.byteLength; i += 65536) {
        const next = compact.slice(-128) + decoder.decode(value.subarray(i, i + 65536), { stream: true })
        compact = compact.slice(0, -128) + next.replace(/[a-zA-Z0-9+/_=-]{128,}/g, 'x')
        if (compact.length > 256 * 1024) {
          compact = null
          break
        }
      }
    } catch {
      compact = null
    }
  }

  return new Response(
    new ReadableStream({
      async pull(controller) {
        try {
          const { value, done } = await reader.read()
          if (done) {
            finish()
            controller.close()
            return
          }
          controller.enqueue(value)
          inspect(value)
        } catch (err) {
          finish()
          controller.error(err)
        }
      },
      cancel(reason) {
        finish()
        return reader.cancel(reason)
      },
    }),
    { headers: res.headers, status: res.status },
  )
}
