import { source } from './activity.mjs'
import { measure, requestStats } from './usage.mjs'
import { bounded, config, fail, json, limited, privateHeaders, sameSite, session } from './access.mjs'
import { requestUploads, transfer } from './transfer.mjs'
import { stagedBody } from './staged.mjs'

// Only these app operations can spend project credits. No caller-supplied endpoint,
// project, API credentials, response ID lookup, or arbitrary Responses tools.
const imageModels = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst']
const imageFields =
  'model size quality complexity background output_format output_compression frame_count frame_duration_ms moderation svg'
const base = 'https://api.openai.com/v1/'
const isId = (v) => typeof v === 'string' && /^(?!.*sk-)[a-z0-9_.:-]{1,128}$/i.test(v)
const object = (v) => v && typeof v === 'object' && !Array.isArray(v)
const only = (v, names) => object(v) && Object.keys(v).every((k) => names.split(' ').includes(k))
const text = (v, n) => typeof v === 'string' && v.length <= n * 2 && Array.from(v).length <= n && !!v.trim()
const int = (x, a, b) => Number.isInteger(x) && a <= x && x <= b
const validSize = (s, gif) => {
  if (s === 'auto') return true
  if (typeof s !== 'string' || !/^[1-9]\d{0,3}x[1-9]\d{0,3}$/.test(s)) return false
  const [w, h] = s.split('x').map(Number)
  return (
    w % 16 === 0 &&
    h % 16 === 0 &&
    Math.max(w, h) <= 3840 &&
    (gif || (w * h >= 655360 && w * h <= 8294400 && w <= h * 3 && h <= w * 3))
  )
}
function imageOptions(b, pub) {
  const fmt = b.output_format
  if (
    !imageModels.includes(b.model) ||
    !['png', 'jpeg', 'webp', 'gif', 'svg'].includes(fmt) ||
    !['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(b.quality) ||
    !['high', 'medium', 'low'].includes(b.complexity) ||
    !['auto', 'opaque', 'transparent'].includes(b.background) ||
    !validSize(b.size, fmt === 'gif') ||
    (b.moderation !== undefined && !['auto', 'low'].includes(b.moderation)) ||
    (b.output_compression !== undefined &&
      (!['jpeg', 'webp'].includes(fmt) || !int(b.output_compression, 0, 100))) ||
    (['gif', 'jpeg'].includes(fmt) && b.background === 'transparent')
  )
    return false
  if (fmt === 'gif') {
    if (!int(b.frame_count, 2, 16) || !int(b.frame_duration_ms, 20, 2000)) return false
  } else if (b.frame_count !== undefined || b.frame_duration_ms !== undefined) return false
  if (
    b.svg !== undefined &&
    (pub ||
      fmt !== 'svg' ||
      !only(b.svg, 'model reasoning') ||
      !isId(b.svg.model) ||
      (b.svg.reasoning !== undefined &&
        (!only(b.svg.reasoning, 'effort') ||
          !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(b.svg.reasoning.effort))))
  )
    return false
  return !pub || b.moderation !== 'low'
}

function reference(r, pub, input = false, layer = false) {
  if (r instanceof File)
    return (
      !input &&
      r.size > 0 &&
      (layer ? r.type === 'image/png' : ['image/png', 'image/jpeg', 'image/webp'].includes(r.type))
    )
  if (!only(r, input ? 'type detail file_id image_url upload_id' : 'file_id image_url upload_id'))
    return false
  if (input && (r.type !== 'input_image' || r.detail !== 'auto')) return false
  if (r.upload_id !== undefined)
    return !pub && r.image_url === undefined && r.file_id === undefined && typeof r.upload_id === 'string'
  if (r.file_id !== undefined)
    return (
      !pub &&
      r.image_url === undefined &&
      typeof r.file_id === 'string' &&
      /^file-[a-zA-Z0-9_-]{1,128}$/.test(r.file_id)
    )
  if (typeof r.image_url !== 'string') return false
  if (r.image_url.startsWith('data:'))
    return (
      layer
        ? /^data:image\/png;base64,[a-z0-9+/]+={0,2}$/i
        : /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i
    ).test(r.image_url)
  if (pub || layer || r.image_url.length > 16384) return false
  try {
    const u = new URL(r.image_url)
    return u.protocol === 'https:' && !u.username && !u.password
  } catch {
    return false
  }
}

function imageRequest(b, edit, pub) {
  if (
    !only(
      b,
      imageFields +
        ' prompt n safety_identifier stream partial_images' +
        (edit ? ' images previous_request_id encrypted_edit_state store mask markup' : ''),
    ) ||
    !imageOptions(b, pub) ||
    !text(b.prompt, 32000) ||
    !int(b.n, 1, pub || b.output_format === 'svg' ? 1 : 10) ||
    (b.safety_identifier !== undefined && !isId(b.safety_identifier)) ||
    (b.stream !== undefined && typeof b.stream !== 'boolean') ||
    (b.stream && (b.n !== 1 || ['svg', 'gif'].includes(b.output_format))) ||
    (b.partial_images !== undefined && (!b.stream || !int(b.partial_images, 0, 3)))
  )
    return false
  if (!edit) return true
  if (
    typeof b.store !== 'boolean' ||
    (pub && (b.store || b.previous_request_id !== undefined || b.encrypted_edit_state !== undefined))
  )
    return false
  if (b.previous_request_id !== undefined)
    return (
      isId(b.previous_request_id) &&
      b.images === undefined &&
      b.encrypted_edit_state === undefined &&
      b.mask === undefined &&
      b.markup === undefined
    )
  if (!Array.isArray(b.images) || !int(b.images.length, 1, 16) || !b.images.every((r) => reference(r, pub)))
    return false
  if (
    b.mask !== undefined &&
    (b.markup !== undefined || b.output_format === 'gif' || !reference(b.mask, pub, false, true))
  )
    return false
  if (b.markup !== undefined && !reference(b.markup, pub, false, true)) return false
  if (
    b.encrypted_edit_state !== undefined &&
    (!text(b.encrypted_edit_state, 4300000) ||
      b.images.length > 2 ||
      b.n !== 1 ||
      b.stream ||
      b.mask ||
      b.markup ||
      b.store ||
      ['svg', 'gif'].includes(b.output_format))
  )
    return false
  return true
}

async function formEdit(req, raw, pub) {
  const input = await new Response(raw, {
    headers: { 'content-type': req.headers.get('content-type') },
  }).formData()
  const check = { images: [], store: false },
    body = new FormData()
  for (const [k, v] of input.entries()) {
    if (typeof v !== 'string') {
      const image = k === 'image[]'
      const mime = v.type
      if (
        !v.size ||
        (image
          ? !['image/png', 'image/jpeg', 'image/webp'].includes(mime)
          : !['mask', 'markup'].includes(k) || mime !== 'image/png') ||
        (k === 'mask' && v.size >= 4000000) ||
        (!image && body.has(k))
      )
        throw Error()
      if (image) check.images.push(v)
      else check[k] = v
      body.append(k, v, 'image-' + check.images.length + '.' + mime.split('/')[1])
      continue
    }
    if (body.has(k)) throw Error()
    if (k === 'svg[model]' || k === 'svg[reasoning][effort]') {
      check.svg ??= {}
      if (k === 'svg[model]') check.svg.model = v
      else check.svg.reasoning = { effort: v }
    } else {
      if (
        !('prompt n safety_identifier stream partial_images encrypted_edit_state ' + imageFields)
          .split(' ')
          .includes(k) ||
        k === 'svg'
      )
        throw Error()
      if (['n', 'partial_images', 'frame_count', 'frame_duration_ms', 'output_compression'].includes(k)) {
        if (!/^\d{1,4}$/.test(v)) throw Error()
        check[k] = Number(v)
      } else if (k === 'stream') {
        if (v !== 'true') throw Error()
        check[k] = true
      } else check[k] = v
    }
    body.append(k, v)
  }
  if (!imageRequest(check, true, pub)) throw Error()
  return body
}

function responses(b, env, pub) {
  if (
    !only(b, 'model store instructions input safety_identifier tools tool_choice max_tool_calls') ||
    b.store !== false ||
    !text(b.instructions, 1024) ||
    (b.safety_identifier !== undefined && !isId(b.safety_identifier)) ||
    !isId(b.model) ||
    !(env.OPENAI_TEXT_MODELS || 'gpt-5.4-mini,gpt-5.4')
      .split(',')
      .map((s) => s.trim())
      .includes(b.model) ||
    !Array.isArray(b.input) ||
    !int(b.input.length, 1, 13)
  )
    return false
  const last = b.input.at(-1)
  if (
    b.input.some((v) => !only(v, 'role content')) ||
    last.role !== 'user' ||
    !Array.isArray(last.content) ||
    !int(last.content.length, 1, 17)
  )
    return false
  const [p, ...refs] = last.content
  if (
    !only(p, 'type text') ||
    p.type !== 'input_text' ||
    !text(p.text, 32000) ||
    !refs.every((r) => reference(r, pub, true))
  )
    return false
  if (b.tools === undefined) {
    if (b.tool_choice !== undefined || b.max_tool_calls !== undefined || b.input.length !== 1) return false
    // Keep the assistant scoped to drafting a prompt, even when the request was built outside the UI.
    b.instructions = 'Only draft image prompts. Follow the requested output language. ' + b.instructions
    b.max_output_tokens = 2048
    return true
  }
  if (
    !Array.isArray(b.tools) ||
    b.tools.length !== 1 ||
    !only(b.tool_choice, 'type') ||
    b.tool_choice.type !== 'image_generation' ||
    b.max_tool_calls !== 1 ||
    !b.input.slice(0, -1).every((m) => ['assistant', 'user'].includes(m.role) && text(m.content, 32000))
  )
    return false
  const t = b.tools[0]
  if (
    !only(t, imageFields + ' type action input_image_mask') ||
    t.type !== 'image_generation' ||
    !imageOptions(t, pub) ||
    !['auto', 'generate', 'edit'].includes(t.action) ||
    (t.input_image_mask !== undefined && !reference(t.input_image_mask, pub, false, true))
  )
    return false
  const hasPrevious = b.instructions === 'image-with-previous'
  if (hasPrevious && (!refs.length || t.action === 'generate' || t.input_image_mask)) return false
  b.instructions =
    'Call the image generation tool once for the latest request. Preserve the exact wording, composition and reference relationships requested by the user. Reply in the language of the request.' +
    (hasPrevious ? ' The last input image is the result of the previous turn.' : '')
  return true
}

const redactId = (v) => (isId(v) ? v : undefined)
async function safeFailure(up, headers) {
  // Provider errors can quote parts of keys, prompts and images. Never relay their text.
  const err = (await up.json().catch(() => null))?.error
  const stage = err?.moderation_details?.moderation_stage
  const param =
    typeof err?.param === 'string' &&
    !/sk-/i.test(err.param) &&
    /^[a-z_]+(?:[\d.[\]a-z_]{0,80})$/.test(err.param)
      ? err.param
      : undefined
  const code =
    typeof err?.code === 'string' && /^[a-z_]{2,64}$/.test(err.code) ? err.code : 'upstream_error'
  return json(
    {
      error: {
        code,
        param,
        ...(['input', 'output', 'unknown'].includes(stage) && {
          moderation_details: { moderation_stage: stage },
        }),
      },
    },
    up.status >= 400 ? up.status : 502,
    headers,
  )
}

export async function studio(req, env = process.env, send = fetch, store) {
  if (req.method !== 'POST') return fail('method_not_allowed', 405)
  if (!sameSite(req) || req.headers.has('authorization')) return fail('access_denied', 403)
  const cfg = config(req, env),
    s = session(req, cfg)
  if (!s) return fail('login_required', 401)
  if (!cfg.ready) return fail('not_configured', 503)
  const op = new URL(req.url).searchParams.get('op')
  if (!['generate', 'edit', 'chat', 'models', 'upload', 'stage', 'release'].includes(op))
    return fail('bad_input', 400)
  if (cfg.pub && ['upload', 'stage', 'release', 'models'].includes(op)) return fail('private_only', 403)
  const upload = op === 'upload' || op === 'stage'
  const blocked = limited(req, upload ? 'upload' : 'studio', upload ? 350 : cfg.pub ? 5 : 100, 60)
  if (blocked) return blocked

  const call = provider(cfg, req.headers.get('x-client-request-id'), req.signal, send)
  if (upload || op === 'release') return transfer(req, cfg, s, op, call, store)
  const files = requestUploads(req, cfg, s)
  if (!files) return fail('bad_input', 400)
  const input = await validated(req, env, cfg, op, false, files)
  if (input instanceof Response) return input
  if (typeof input.body === 'function') {
    try {
      input.body = await input.body(store)
    } catch {
      console.warn('Reference transfer failed [read]')
      return fail('reference_unavailable', 409)
    }
  }
  const res = await execute(op, input.body, call)
  return input.stats ? measure(res, cfg, source(req, cfg, s), input.stats, store) : res
}

export function provider(cfg, clientId, signal, send) {
  const headers = new Headers({
    authorization: 'Bearer ' + cfg.key,
    'x-client-request-id': redactId(clientId) || crypto.randomUUID(),
  })
  if (cfg.organization) headers.set('openai-organization', cfg.organization)
  if (cfg.project) headers.set('openai-project', cfg.project)
  return (path, body, method = body ? 'POST' : 'GET') => {
    const output = new Headers(headers)
    if (typeof body === 'string') output.set('content-type', 'application/json')
    return send(base + path, {
      headers: output,
      body,
      method,
      signal,
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
    })
  }
}

export async function validated(req, env, cfg, op, background = false, files = []) {
  let body, raw, stats
  if (op !== 'models') {
    const mime = req.headers.get('content-type') || ''
    try {
      raw = await bounded(req, 4_370_000)
      if (op === 'edit' && /^multipart\/form-data;/i.test(mime)) {
        body = await formEdit(req, raw, cfg.pub)
        if (cfg.analytics) stats = requestStats(op, body, background)
      } else {
        if (mime.split(';')[0] !== 'application/json') return fail('bad_input', 415)
        const b = JSON.parse(raw.toString())
        if (!(op === 'chat' ? responses(b, env, cfg.pub) : imageRequest(b, op === 'edit', cfg.pub)))
          return fail(cfg.pub ? 'public_restriction' : 'bad_input', 400)
        if (background && (b.stream || (op === 'chat' && !b.tools))) return fail('bad_input', 400)
        if (cfg.analytics) stats = requestStats(op, b, background)
        body = stagedBody(b, files)
      }
      if (background && body instanceof FormData && body.has('stream')) return fail('bad_input', 400)
    } catch (e) {
      return fail(
        e instanceof RangeError ? 'request_too_large' : cfg.pub ? 'public_restriction' : 'bad_input',
        e instanceof RangeError ? 413 : 400,
      )
    }
  }
  return { body, raw, stats }
}

export async function execute(op, body, call) {
  const path = {
    generate: 'images/generations',
    edit: 'images/edits',
    chat: 'responses',
    models: 'models',
  }[op]
  try {
    const res = await call(path, body)
    const responseHeaders = { ...privateHeaders }
    const id = redactId(res.headers.get('x-request-id'))
    if (id) responseHeaders['x-request-id'] = id
    if (!res.ok) return await safeFailure(res, responseHeaders)
    if (op === 'models') {
      const models = (await res.json()).data
      if (!Array.isArray(models)) throw Error()
      return json(
        { data: imageModels.filter((id) => models.some((m) => m.id === id)).map((id) => ({ id })) },
        200,
        responseHeaders,
      )
    }
    const type = res.headers.get('content-type')?.split(';')[0]
    if (!res.body || !['application/json', 'text/event-stream'].includes(type)) throw Error()
    // Preserve SSE and stream large JSON results (in particular 4K PNGs), without buffering.
    return new Response(res.body, {
      headers: {
        ...responseHeaders,
        'content-type': type,
        'cache-control': 'private, no-store, no-transform',
      },
    })
  } catch {
    return fail('upstream_error', 502)
  }
}
