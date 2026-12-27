const models = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'] as const
const formats = ['png', 'jpeg', 'webp', 'svg', 'gif'] as const
const qualities = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const
const rasterInputs = ['image/png', 'image/jpeg', 'image/webp']

export type Settings = {
  model: (typeof models)[number]
  size: string
  quality: (typeof qualities)[number]
  complexity: 'low' | 'medium' | 'high'
  background: 'auto' | 'opaque' | 'transparent'
  output_format: (typeof formats)[number]
  output_compression: number
  n: number
  partial_images: number
  frame_count: number
  frame_duration_ms: number
  svg_model?: string
}

type RequestOptions = {
  settings: Settings
  prompt: string
  images: File[]
  markup?: File
  key: string
  signal: AbortSignal
  onPreview: (blob: Blob) => void
}

type Result = { files: Blob[]; cost?: number }
type Format = Settings['output_format']

const integer = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max
const previews = (s: Settings) =>
  s.n === 1 && s.output_format !== 'svg' && s.output_format !== 'gif' ? s.partial_images : 0

function sizeError(size: string, gif: boolean) {
  if (size === 'auto') return ''
  if (typeof size !== 'string' || !/^[1-9]\d{0,3}x[1-9]\d{0,3}$/.test(size)) {
    return '请输入有效的宽度和高度，如 1536 × 1024。'
  }
  const [w, h] = size.split('x').map(Number)
  if (w % 16 || h % 16) return '宽度和高度都需要是 16 的倍数。'
  if (w > 3840 || h > 3840) return '宽度和高度均不能超过 3840 像素。'
  // GIFs have a separate frame budget. In particular, 512×512 is valid.
  if (!gif) {
    if (w > h * 3 || h > w * 3) return '宽高比须介于 1:3 与 3:1 之间。'
    if (w * h < 655360 || w * h > 8294400) return '总像素数须介于 655,360 与 8,294,400 之间。'
  }
  return ''
}

export function validate(s: Settings, prompt: string, images: File[], markup?: File): string {
  if (!prompt.trim()) return '请先写下想生成的画面。'
  if (Array.from(prompt.trim()).length > 32000) return '提示词最多 32,000 个字符。'
  if (!models.includes(s.model)) return '请选择 GPT Image 2.6 模型。'
  if (!formats.includes(s.output_format)) return '请选择有效的输出格式。'
  if (!qualities.includes(s.quality)) return '请选择有效的画质。'
  if (!['low', 'medium', 'high'].includes(s.complexity)) return '请选择构图复杂度。'
  if (!['auto', 'opaque', 'transparent'].includes(s.background)) return '请选择有效的背景。'
  if (s.background === 'transparent' && ['jpeg', 'gif'].includes(s.output_format)) {
    return '透明背景请使用 PNG、WebP 或 SVG。'
  }
  if (!integer(s.n, 1, 10)) return '一次可生成 1 至 10 张图片。'
  if (!integer(previews(s), 0, 3)) return '预览图数量须为 0 至 3。'
  if (s.output_format === 'svg' && s.svg_model && !/^(?!sk-)[a-zA-Z0-9._:-]{1,100}$/.test(s.svg_model))
    return '请填写正确的 SVG 编写模型 ID，项目未启用时请留空。'
  if (s.output_format === 'svg' && s.n !== 1) return 'SVG 每次只支持生成 1 张。'
  if (s.output_format === 'gif') {
    if (!integer(s.frame_count, 2, 16)) return 'GIF 帧数须为 2 至 16。'
    if (!integer(s.frame_duration_ms, 20, 2000) || s.frame_duration_ms % 10) {
      return 'GIF 每帧时长须为 20 至 2000 毫秒，且为 10 的倍数。'
    }
  }
  if (['jpeg', 'webp'].includes(s.output_format) && !integer(s.output_compression, 0, 100)) {
    return '压缩值须为 0 至 100 的整数。'
  }
  if (images.length > 16) return '最多可添加 16 张参考图。'
  if (images.some((f) => !rasterInputs.includes(f.type))) return '参考图仅支持 PNG、JPEG 或 WebP。'
  if (images.some((f) => !f.size || f.size >= 50_000_000)) return '请确认每张参考图非空且小于 50 MB。'
  if (
    markup &&
    (!images.length || markup.type !== 'image/png' || !markup.size || markup.size >= 50_000_000)
  ) {
    return '标注需要一张参考图和一张小于 50 MB 的透明 PNG 标注图层。'
  }
  return sizeError(s.size, s.output_format === 'gif')
}

// Match the GPT Image 2.6 calculator at developers.openai.com/api/docs/guides/image-generation#calculating-costs.
// Estimates output only. Fewer previews may arrive than requested. Inputs are billed separately.
export function estimate(s: Settings): number | null {
  if (
    s.size === 'auto' ||
    s.quality === 'auto' ||
    ['gif', 'svg'].includes(s.output_format) ||
    validate(s, 'x', [])
  )
    return null
  const [w, h] = s.size.split('x').map(Number)
  const long = { low: 16, medium: 24, high: 48, xhigh: 64, max: 96 }[s.quality]
  const multiplier = { low: 4.2, medium: 3.3, high: 1, xhigh: 1, max: 1 }[s.quality]
  const scaled = long / (Math.max(w, h) / Math.min(w, h))
  const floor = Math.floor(scaled)
  const short = scaled - floor === 0.5 ? floor + (floor % 2) : Math.round(scaled)
  const base = Math.ceil((long * short * (2_000_000 + w * h)) / 4_000_000)
  const tokens = Math.ceil(base * multiplier) * s.n + previews(s) * 100
  return (tokens * 30) / 1_000_000
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

function result(files: Blob[], s: Settings, data: Record<string, unknown>): Result {
  const usage = record(data.usage)
  const inputs = record(usage.input_tokens_details)
  const text = inputs.text_tokens
  const images = inputs.image_tokens
  const output = usage.output_tokens
  const details = record(usage.output_tokens_details)
  if (
    previews(s) ||
    ['gif', 'svg'].includes(s.output_format) ||
    data.svg_usage ||
    typeof text !== 'number' ||
    typeof images !== 'number' ||
    typeof output !== 'number' ||
    ![text, images, output].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    output === 0 ||
    usage.input_tokens !== text + images ||
    usage.total_tokens !== text + images + output ||
    (usage.output_tokens_details && (details.text_tokens !== 0 || details.image_tokens !== output))
  ) {
    return { files }
  }
  return { files, cost: (text * 5 + images * 8 + output * 30) / 1_000_000 }
}

class RequestError extends Error {}

function apiError(status: number, body: unknown, checking = false) {
  const payload = record(body)
  const err = payload.error ? record(payload.error) : payload
  let message = '请求失败，请检查设置后再试。'
  if (status === 401 || err.code === 'invalid_api_key') message = 'API Key 无效或已失效，请重新输入。'
  else if (
    err.code === 'insufficient_quota' ||
    err.code === 'billing_hard_limit_reached' ||
    err.code === 'credit_balance_exhausted'
  ) {
    message = '额度不足或已达到消费上限，请检查此 Key 所属组织的赠送额度和账单。'
  } else if (err.code === 'moderation_blocked' || err.code === 'content_policy_violation') {
    message = '内容未通过安全检查，请调整提示词或参考图。'
  } else if (checking && status === 403) message = '此 Key 无权读取模型列表，仍可尝试直接生图。'
  else if (status === 403 || status === 404 || err.code === 'model_not_found') {
    message = '当前项目无法使用此模型或功能，请检查项目权限和组织验证状态。'
  } else if (status === 429) message = '请求过于频繁，请稍后再试。'
  else if (status === 413) message = '请求体积过大，请减少参考图或压缩图片。'
  else if (status === 400 || status === 422)
    message = '请求参数未被接受，请检查图片、尺寸和输出格式，GIF 和 SVG 需要项目权限。'
  else if (status >= 500) message = 'OpenAI 服务暂时不可用，请稍后再试。'
  return new RequestError(message)
}

// Only surface messages we authored. Upstream errors can quote the caller’s key or prompt.
async function safe<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
  try {
    signal.throwIfAborted()
    return await action()
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new DOMException('已取消请求。', 'AbortError')
    }
    if (error instanceof RequestError) throw error
    throw new RequestError('无法连接 OpenAI 或连接中断，请检查网络。')
  }
}

async function request(
  path: 'models' | 'images/generations' | 'images/edits',
  key: string,
  signal: AbortSignal,
  body?: string | FormData,
) {
  const token = key.trim()
  if (!/^[\x21-\x7E]+$/.test(token)) throw new RequestError('请输入有效的 API Key。')
  const headers = new Headers({ Authorization: 'Bearer ' + token })
  if (typeof body === 'string') headers.set('Content-Type', 'application/json')
  const res = await fetch('https://api.openai.com/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers,
    signal,
    body,
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
  })
  if (!res.ok) throw apiError(res.status, await res.json().catch(() => null), path === 'models')
  return res
}

async function responseData(res: Response) {
  const payload = record(await res.json().catch(() => null))
  if (payload.error) throw apiError(res.status, payload)
  if (!Array.isArray(payload.data)) throw new RequestError('OpenAI 返回的数据不完整，请检查网络。')
  return { payload, items: payload.data as unknown[] }
}

export function checkKey(key: string, signal: AbortSignal): Promise<string[]> {
  return safe(signal, async () => {
    const { items } = await responseData(await request('models', key, signal))
    const ids = new Set(items.map((item) => record(item).id))
    return models.filter((id) => ids.has(id))
  })
}

function matches(bytes: Uint8Array, mime: string) {
  const at = (offset: number, value: string) =>
    String.fromCharCode(...bytes.subarray(offset, offset + value.length)) === value
  if (mime === 'image/png') return at(0, '\x89PNG\r\n\x1a\n') && at(12, 'IHDR')
  if (mime === 'image/jpeg') return at(0, '\xff\xd8\xff')
  if (mime === 'image/webp') return at(0, 'RIFF') && at(8, 'WEBPVP8')
  if (mime === 'image/gif') return at(0, 'GIF87a') || at(0, 'GIF89a')
  if (mime !== 'image/svg+xml') return false
  const xml = new TextDecoder().decode(bytes).trim()
  if (/<!DOCTYPE|<\?xml-stylesheet/i.test(xml)) return false
  // Type check only. The caller must sanitize SVG content before use.
  if (typeof DOMParser === 'undefined') {
    return /^(?:<\?xml[^>]*>\s*)?<svg[\s>]/.test(xml) && /<\/svg>$/.test(xml)
  }
  const root = new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement
  return root.localName === 'svg' && root.namespaceURI === 'http://www.w3.org/2000/svg'
}

async function checkInputs(images: File[], markup?: File) {
  for (const file of markup ? [...images, markup] : images) {
    if (!matches(new Uint8Array(await file.slice(0, 16).arrayBuffer()), file.type)) {
      throw new RequestError('无法识别图片内容，请检查图片格式。')
    }
  }
  if (!markup) return
  const size = async (file: File) => {
    const bitmap = await createImageBitmap(file)
    const { width, height } = bitmap
    bitmap.close()
    return { width, height }
  }
  try {
    const base = await size(images[0])
    const layer = await size(markup)
    if (
      base.width !== layer.width ||
      base.height !== layer.height ||
      layer.width * layer.height > 16_777_216
    ) {
      throw new RequestError('标注必须与第一张参考图尺寸一致，且不超过 16,777,216 像素。')
    }
  } catch (e) {
    if (e instanceof RequestError) throw e
    throw new RequestError('无法读取参考图或标注，请重新添加图片。')
  }
}

function decodeImage(data: Record<string, unknown>, format: Format) {
  const encoded = data.b64_json
  if (typeof encoded !== 'string' || !encoded) throw new RequestError('OpenAI 未返回图片。')
  const mime = format === 'svg' ? 'image/svg+xml' : 'image/' + format
  try {
    const binary = atob(encoded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    if (matches(bytes, mime)) return new Blob([bytes], { type: mime })
  } catch {
    /* Invalid base64. Never render or log the original payload. */
  }
  throw new RequestError('返回的图片格式异常，无法显示。')
}

// Keep a three-character overlap for split CRLF delimiters. Rescanning a whole
// multi-megabyte base64 string on every incoming chunk would take quadratic time.
async function* eventFrames(stream: NonNullable<Response['body']>) {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader()
  let overlap = ''
  let pieces: string[] = []
  try {
    while (true) {
      const { done, value } = await reader.read()
      const chunk = overlap + (value ?? '')
      const separator = /\r?\n\r?\n|\r\r/g
      let start = 0
      let match
      while ((match = separator.exec(chunk))) {
        pieces.push(chunk.slice(start, match.index))
        yield pieces.join('')
        pieces = []
        start = separator.lastIndex
      }
      if (done) {
        pieces.push(chunk.slice(start))
        yield pieces.join('')
        return
      }
      const cut = Math.max(start, chunk.length - 3)
      pieces.push(chunk.slice(start, cut))
      overlap = chunk.slice(cut)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function streamResult(res: Response, options: RequestOptions, prefix: string): Promise<Result> {
  if (!res.body) throw new RequestError('未收到图片数据。')
  const { settings, onPreview } = options
  for await (const frame of eventFrames(res.body)) {
    const lines = frame.split(/\r\n|[\n\r]/)
    const raw = lines
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n')
    if (!raw || raw === '[DONE]') continue
    let item: Record<string, unknown>
    try {
      item = record(JSON.parse(raw))
    } catch {
      throw new RequestError('预览数据不完整，连接可能已中断。')
    }
    const type =
      item.type ??
      lines
        .find((l) => l.startsWith('event:'))
        ?.slice(6)
        .trim()
    if (item.error || type === 'error' || type === prefix + '.failed') throw apiError(200, item)
    if (type === prefix + '.partial_image') onPreview(decodeImage(item, settings.output_format))
    if (type === prefix + '.completed')
      return result([decodeImage(item, settings.output_format)], settings, item)
  }
  throw new RequestError('连接已结束，未收到最终图片。')
}

export function generate(options: RequestOptions): Promise<Result> {
  const { settings: s, images, markup, key, signal, prompt } = options
  return safe(signal, async () => {
    const problem = validate(s, prompt, images, markup)
    if (problem) throw new RequestError(problem)
    await checkInputs(images, markup)
    signal.throwIfAborted()
    const fields = {
      model: s.model,
      size: s.size,
      quality: s.quality,
      prompt: prompt.trim(),
      complexity: s.complexity,
      background: s.background,
      output_format: s.output_format,
      n: s.n,
      ...(['jpeg', 'webp'].includes(s.output_format) && { output_compression: s.output_compression }),
      ...(s.output_format === 'gif' && {
        frame_count: s.frame_count,
        frame_duration_ms: s.frame_duration_ms,
      }),
      ...(previews(s) && { stream: true, partial_images: s.partial_images }),
    }
    let res: Response
    if (images.length) {
      const form = new FormData()
      for (const [field, value] of Object.entries(fields)) form.append(field, String(value))
      if (s.output_format === 'svg' && s.svg_model) form.append('svg[model]', s.svg_model)
      images.forEach((file, i) =>
        form.append('image[]', file, 'reference-' + (i + 1) + '.' + file.type.slice(6)),
      )
      if (markup) form.append('markup', markup, 'markup.png')
      res = await request('images/edits', key, signal, form)
    } else {
      res = await request(
        'images/generations',
        key,
        signal,
        JSON.stringify(
          s.output_format === 'svg' && s.svg_model ? { ...fields, svg: { model: s.svg_model } } : fields,
        ),
      )
    }
    if (previews(s) && !res.headers.get('Content-Type')?.includes('application/json')) {
      return streamResult(res, options, images.length ? 'image_edit' : 'image_generation')
    }
    const { payload, items } = await responseData(res)
    if (!items.length) throw new RequestError('OpenAI 未返回图片。')
    return result(
      items.map((item) => decodeImage(record(item), s.output_format)),
      s,
      payload,
    )
  })
}
