import { tr } from './i18n.ts'
import { prepare, release, TransferError, webHeaders, writeOptions } from './transport.ts'
import { sizeError } from './resolution.ts'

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
  svg_effort?: string
  moderation?: 'auto' | 'low'
  safety_identifier?: string
  stream?: boolean
  store?: boolean
}

export type Reference = File | string

export type ApiContext = {
  publicSite?: boolean
  onSubmit?: () => void
  clientId?: string
  backgroundSend?: (
    op: string,
    body: string | FormData,
    headers: Headers,
    receipts: string[],
  ) => Promise<Response>
}
export type RequestOptions = ApiContext & {
  settings: Settings
  prompt: string
  images: File[]
  references?: Reference[]
  markup?: File
  mask?: File
  previous_request_id?: string
  encrypted_edit_state?: string
  signal: AbortSignal
  onPreview: (blob: Blob, index: number) => void
}

export type Usage = {
  cached_tokens?: number
  cached_tokens_details?: { cached_image_tokens?: number; cached_text_tokens?: number }
  input_tokens?: number
  output_tokens?: number
  total_tokens?: number
  input_tokens_details?: { text_tokens?: number; image_tokens?: number; cached_tokens?: number }
  output_tokens_details?: { text_tokens?: number; image_tokens?: number; reasoning_tokens?: number }
}
export type SvgUsage = Usage & { model?: string; reasoning_tokens?: number }

export type ApiMeta = {
  requestId?: string
  clientId?: string
  model?: string
  quality?: string
  size?: string
  background?: string
  output_format?: string
  created?: number
  usage?: Usage
  svg_usage?: SvgUsage
  imageCost?: number
  previews?: number
  stored?: boolean
  responseId?: string
  text?: string
  mainModel?: string
  mainUsage?: Usage
  action?: 'edit' | 'generate' | 'auto'
  revisedPrompt?: string
}

export type Result = {
  files: Blob[]
  states: (string | undefined)[]
  failed: number
  cost?: number
  meta: ApiMeta
}
type Format = Settings['output_format']
const svgEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

const integer = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max
const canStream = (s: Settings) => s.n === 1 && s.output_format !== 'svg' && s.output_format !== 'gif'
const previews = (s: Settings) => (canStream(s) && s.stream !== false ? s.partial_images : 0)
export const streaming = (s: Settings) => canStream(s) && (s.stream ?? s.partial_images > 0)

export const identifier = (s: unknown) =>
  typeof s === 'string' && /^(?!.*sk-)[a-z0-9_.:-]{1,128}$/i.test(s) ? s : undefined

export function validateReference(input: string): string {
  if (/^file-[a-zA-Z0-9_-]{1,128}$/.test(input)) return ''
  if (input.startsWith('data:')) {
    const prefix = /^data:(image\/(?:jpeg|png|webp));base64,/i.exec(input)
    if (!prefix) return tr('请使用 PNG、JPEG 或 WebP 的 Base64 数据网址。')
    const content = input.slice(prefix[0].length)
    const length =
      Math.floor((content.length * 3) / 4) - (content.endsWith('==') ? 2 : content.endsWith('=') ? 1 : 0)
    if (length >= 50_000_000) return tr('每张参考图须小于 50 MB。')
    try {
      if (
        content.length % 4 !== 1 &&
        /^[a-zA-Z0-9+/]+={0,2}$/.test(content) &&
        matches(
          Uint8Array.from(atob(content.slice(0, 32)), (c) => c.charCodeAt(0)),
          prefix[1].toLowerCase(),
        )
      )
        return ''
    } catch {
      /* Never echo user-provided data. */
    }
    return tr('请检查图片的 Base64 内容和格式。')
  }
  try {
    const url = new URL(input)
    if (/^https:\/\//i.test(input) && !url.username && !url.password && url.hostname) return ''
  } catch {
    /* Not a URL */
  }
  return tr('请提供 HTTPS 图片网址、图片数据网址或 file- 开头的文件 ID。')
}

export function validate(
  s: Settings,
  prompt: string,
  images: Reference[],
  markup?: File,
  mask?: File,
): string {
  if (!prompt.trim()) return tr('请先写下想生成的画面。')
  if (Array.from(prompt.trim()).length > 32000) return tr('提示词最多 32,000 个字符。')
  if (s.moderation !== undefined && !['auto', 'low'].includes(s.moderation))
    return tr('请选择有效的审核级别。')
  if (s.safety_identifier && !identifier(s.safety_identifier))
    return tr('安全标识请使用 1–128 位匿名编号，不要填写密钥或个人信息。')
  if (s.output_format === 'svg' && s.svg_effort && (!s.svg_model || !svgEfforts.includes(s.svg_effort)))
    return tr('SVG 推理强度需配合已获授权的编写模型使用。')
  if (!models.includes(s.model)) return tr('请选择 GPT Image 2.6 模型。')
  if (!formats.includes(s.output_format)) return tr('请选择有效的输出格式。')
  if (!qualities.includes(s.quality)) return tr('请选择有效的画质。')
  if (!['low', 'medium', 'high'].includes(s.complexity)) return tr('请选择构图复杂度。')
  if (!['auto', 'opaque', 'transparent'].includes(s.background)) return tr('请选择有效的背景。')
  if (s.background === 'transparent' && ['jpeg', 'gif'].includes(s.output_format)) {
    return tr('透明背景请使用 PNG、WebP 或 SVG。')
  }
  if (!integer(s.n, 1, 10)) return tr('一次可生成 1 至 10 张图片。')
  if (!integer(previews(s), 0, 3)) return tr('预览图数量须为 0 至 3。')
  if (s.output_format === 'svg' && s.svg_model && !/^(?!sk-)[a-zA-Z0-9._:-]{1,100}$/.test(s.svg_model))
    return tr('请填写正确的 SVG 编写模型 ID，项目未启用时请留空。')
  if (s.output_format === 'svg' && s.n !== 1) return tr('SVG 每次只支持生成 1 张。')
  if (s.output_format === 'gif') {
    if (!integer(s.frame_count, 2, 16)) return tr('GIF 帧数须为 2 至 16。')
    if (!integer(s.frame_duration_ms, 20, 2000)) {
      return tr('GIF 每帧时长须为 20 至 2000 毫秒的整数。')
    }
  }
  if (['jpeg', 'webp'].includes(s.output_format) && !integer(s.output_compression, 0, 100)) {
    return tr('压缩值须为 0 至 100 的整数。')
  }
  if (images.length > 16) return tr('最多可添加 16 张参考图。')
  for (const ref of images) {
    if (typeof ref === 'string') {
      const problem = validateReference(ref)
      if (problem) return problem
    }
  }
  const files = images.filter((f) => typeof f !== 'string')
  if (files.some((f) => !rasterInputs.includes(f.type))) return tr('参考图仅支持 PNG、JPEG 或 WebP。')
  if (files.some((f) => !f.size || f.size >= 50_000_000)) return tr('请确认每张参考图非空且小于 50 MB。')
  if (
    markup &&
    (!images.length || markup.type !== 'image/png' || !markup.size || markup.size >= 50_000_000)
  ) {
    return tr('标注需要一张参考图和一张小于 50 MB 的透明 PNG 标注图层。')
  }
  if (mask && markup) return tr('遮罩和标注不能同时使用。')
  if (mask && s.output_format === 'gif') return tr('GIF 不支持遮罩。')
  if (mask && (!images.length || mask.type !== 'image/png' || !mask.size || mask.size >= 4_000_000)) {
    return tr('遮罩需要一张参考图和一张小于 4 MB 的透明 PNG。')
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

export const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

function natural(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

// Only retain documented numbers. Never copy opaque response objects into history.
export function readUsage(value: unknown): Usage | undefined {
  if (!value || typeof value !== 'object') return
  const v = record(value),
    input = record(v.input_tokens_details),
    output = record(v.output_tokens_details)
  const usage: Usage = {
    input_tokens: natural(v.input_tokens),
    output_tokens: natural(v.output_tokens),
    total_tokens: natural(v.total_tokens),
  }
  if (natural(v.cached_tokens) !== undefined) usage.cached_tokens = natural(v.cached_tokens)
  if (v.cached_tokens_details) {
    const c = record(v.cached_tokens_details)
    usage.cached_tokens_details = {
      cached_text_tokens: natural(c.cached_text_tokens),
      cached_image_tokens: natural(c.cached_image_tokens),
    }
  }
  if (v.input_tokens_details)
    usage.input_tokens_details = {
      image_tokens: natural(input.image_tokens),
      text_tokens: natural(input.text_tokens),
      cached_tokens: natural(input.cached_tokens),
    }
  if (v.output_tokens_details)
    usage.output_tokens_details = {
      image_tokens: natural(output.image_tokens),
      text_tokens: natural(output.text_tokens),
      reasoning_tokens: natural(output.reasoning_tokens),
    }
  return usage
}

// Standard rate estimate from reported image usage. Never add preview tokens
// again on top of reported totals, guess the author model's price, or bill
// Responses main-model usage at the image token rate.
function renderingCost(usage?: Usage) {
  const text = usage?.input_tokens_details?.text_tokens
  const images = usage?.input_tokens_details?.image_tokens
  const output = usage?.output_tokens
  const details = usage?.output_tokens_details
  if (
    text === undefined ||
    images === undefined ||
    !output ||
    usage?.input_tokens !== text + images ||
    usage.total_tokens !== text + images + output ||
    (details && ((details.text_tokens ?? 0) !== 0 || details.image_tokens !== output))
  )
    return
  const ct = usage.cached_tokens_details?.cached_text_tokens,
    ci = usage.cached_tokens_details?.cached_image_tokens
  if (
    ct !== undefined &&
    ci !== undefined &&
    ct <= text &&
    ci <= images &&
    (usage.cached_tokens === undefined || ct + ci === usage.cached_tokens)
  ) {
    return ((text - ct) * 5 + ct * 1.25 + (images - ci) * 8 + ci * 2 + output * 30) / 1_000_000
  }
  return (text * 5 + images * 8 + output * 30) / 1_000_000
}

export function readMeta(data: Record<string, unknown>): ApiMeta {
  const usage = readUsage(data.usage)
  const svg = record(data.svg_usage)
  return {
    created: natural(data.created ?? data.created_at),
    model: identifier(data.model),
    background: identifier(data.background),
    quality: identifier(data.quality),
    size: identifier(data.size),
    output_format: identifier(data.output_format),
    usage,
    imageCost: renderingCost(usage),
    svg_usage: data.svg_usage
      ? {
          ...readUsage(svg),
          model: identifier(svg.model),
          reasoning_tokens: natural(svg.reasoning_tokens),
        }
      : undefined,
  }
}

export async function readImages(items: unknown[], s: Settings, meta: ApiMeta): Promise<Result> {
  const files: Blob[] = []
  const states: (string | undefined)[] = []
  let firstError: unknown
  for (const raw of items) {
    const image = record(raw)
    try {
      const blob = decodeImage(image, s.output_format)
      // A truncated PNG may still have a valid signature. Verify batch members
      // serially, releasing each bitmap immediately, before saving the siblings.
      if (items.length > 1 && s.output_format !== 'svg' && typeof createImageBitmap === 'function') {
        try {
          const bitmap = await createImageBitmap(blob)
          bitmap.close()
        } catch {
          throw new RequestError(tr('返回的图片数据不完整，请核对用量后再重试。'))
        }
      }
      const state = image.encrypted_edit_state
      files.push(blob)
      states.push(
        typeof state === 'string' && state.length > 0 && state.length <= 33_555_456 ? state : undefined,
      )
    } catch (e) {
      firstError ??= e
    }
  }
  if (!files.length) throw firstError ?? new RequestError(tr('OpenAI 未返回图片。'))
  return {
    files,
    states,
    meta,
    failed: Math.max(items.length, s.n) - files.length,
    cost: meta.svg_usage || s.output_format === 'svg' || meta.mainModel ? undefined : meta.imageCost,
  }
}

export class RequestError extends Error {
  status?: number
  code?: string
  param?: string
  stage?: string
  requestId?: string
  clientId?: string
}

const codes = new Set([
  'invalid_api_key',
  'insufficient_quota',
  'billing_hard_limit_reached',
  'credit_balance_exhausted',
  'moderation_blocked',
  'content_policy_violation',
  'model_not_found',
  'rate_limit_exceeded',
  'invalid_value',
  'invalid_request_error',
  'invalid_image',
  'invalid_image_format',
  'invalid_image_url',
  'invalid_image_size',
  'invalid_prompt',
  'invalid_parameter',
  'unsupported_parameter',
  'unsupported_value',
  'invalid_model',
  'missing_required_parameter',
  'unknown_parameter',
  'server_error',
  'permission_denied',
  'request_too_large',
  'invalid_file',
  'invalid_file_id',
  'image_too_large',
  'image_too_small',
  'invalid_type',
  'context_length_exceeded',
])
const paramPattern =
  /^(?:model|input|image|images|prompt|size|quality|n|complexity|moderation|mask|markup|stream|partial_images|store|encrypted_edit_state|previous_request_id|frame_count|frame_duration_ms|output_format|background|svg|output_compression|safety_identifier|tools)(?:\[\d{1,2}\])?(?:\.(?:image_url|file_id|reasoning|effort|model)){0,2}$/

export function apiError(status: number, body: unknown, checking = false) {
  const payload = record(body)
  const err = payload.error ? record(payload.error) : payload
  let message = tr('请求失败，请检查设置后再试。')
  if (err.code === 'login_required') message = tr('登录已过期，请重新登录。')
  else if (err.code === 'not_configured') message = tr('网站尚未配置有效的 OpenAI 密钥。')
  else if (err.code === 'public_restriction' || err.code === 'private_only')
    message = tr('公开站点限单张和标准审核。请使用本地参考图，关闭续编、远程引用和模型自定义。')
  else if (err.code === 'bad_input')
    message = tr('请求不符合站点限制，请检查模型名称、图片参数和输入格式。')
  else if (status === 401 || err.code === 'invalid_api_key')
    message = tr('服务端 API Key 无效或已失效，请联系站点管理员。')
  else if (
    err.code === 'insufficient_quota' ||
    err.code === 'billing_hard_limit_reached' ||
    err.code === 'credit_balance_exhausted'
  ) {
    message = tr('额度不足或已达到消费上限，请检查站点所属项目的额度和账单。')
  } else if (err.code === 'moderation_blocked' || err.code === 'content_policy_violation') {
    message = tr('内容未通过安全检查，请调整提示词或参考图。')
  } else if (checking && status === 403) message = tr('此项目无权读取模型列表，仍可尝试直接生图。')
  else if (status === 403 || status === 404 || err.code === 'model_not_found') {
    message = tr('当前项目无法使用此模型或功能，请检查项目权限和组织验证状态。')
  } else if (status === 429) message = tr('请求过于频繁，请稍后再试。')
  else if (status === 413) message = tr('请求体积过大，请减少参考图或压缩图片。')
  else if (status === 400 || status === 422)
    message = tr('请求参数未被接受，请检查图片、尺寸和输出格式，GIF 和 SVG 需要项目权限。')
  else if (status >= 500) message = tr('OpenAI 服务暂时不可用，请稍后再试。')
  const error = new RequestError(message)
  error.status = status
  if (typeof err.code === 'string' && codes.has(err.code)) error.code = err.code
  if (typeof err.param === 'string' && paramPattern.test(err.param)) error.param = err.param
  const stage = record(err.moderation_details).moderation_stage
  if (stage === 'input' || stage === 'output' || stage === 'unknown') error.stage = stage
  return error
}

// Only surface messages we authored. Upstream errors can quote the caller’s key or prompt.
export type Auth = ApiContext & { signal: AbortSignal }
type Endpoint = 'models' | 'images/generations' | 'images/edits' | 'responses'

export async function callApi<T extends { meta: ApiMeta }>(
  options: Auth,
  action: (send: (path: Endpoint, body?: string | FormData) => Promise<Response>) => Promise<T>,
): Promise<T> {
  const { signal } = options
  const receipts: string[] = []
  const clientId = identifier(options.clientId) ?? crypto.randomUUID()
  let requestId: string | undefined
  async function send(path: Endpoint, body?: string | FormData) {
    signal.throwIfAborted()
    const op = {
      models: 'models',
      'images/generations': 'generate',
      'images/edits': 'edit',
      responses: 'chat',
    }[path]
    if (body) body = await prepare(body, signal, receipts, options.publicSite)
    const headers = new Headers({ ...webHeaders, 'X-Client-Request-Id': clientId })
    if (typeof body === 'string') headers.set('Content-Type', 'application/json')
    signal.throwIfAborted()
    options.onSubmit?.()
    const res =
      options.backgroundSend && body
        ? await options.backgroundSend(op, body, headers, receipts)
        : await fetch('/api/studio?op=' + op, { ...writeOptions, headers, body, signal })
    requestId = identifier(res.headers.get('x-request-id'))
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      if (data?.error?.code === 'login_required' && typeof window !== 'undefined')
        window.dispatchEvent(new Event('session-expired'))
      throw apiError(res.status, data, path === 'models')
    }
    return res
  }
  try {
    signal.throwIfAborted()
    const result = await action(send)
    result.meta.requestId = requestId
    result.meta.clientId = clientId
    return result
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new DOMException(tr('已取消请求。'), 'AbortError')
    }
    const failure =
      error instanceof RequestError
        ? error
        : new RequestError(
            error instanceof TransferError ? error.message : tr('无法连接网站或连接中断，请检查网络。'),
          )
    failure.requestId ??= requestId
    failure.clientId = clientId
    throw failure
  } finally {
    if (receipts.length) void release(receipts)
  }
}

async function responseData(res: Response) {
  const payload = record(await res.json().catch(() => null))
  if (payload.error) throw apiError(res.status, payload)
  if (!Array.isArray(payload.data)) throw new RequestError(tr('OpenAI 返回的数据不完整，请检查网络。'))
  return { payload, items: payload.data as unknown[] }
}

export async function checkConnection(signal: AbortSignal): Promise<string[]> {
  const response = await callApi({ signal }, async (send) => {
    const { items } = await responseData(await send('models'))
    const ids = new Set(items.map((item) => record(item).id))
    return { meta: {}, ids: models.filter((id) => ids.has(id)) }
  })
  return response.ids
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

export async function checkInputs(images: Reference[], markup?: File, mask?: File) {
  const layer = mask ?? markup
  for (const file of layer ? [...images, layer] : images) {
    if (typeof file === 'string') continue
    if (!matches(new Uint8Array(await file.slice(0, 16).arrayBuffer()), file.type)) {
      throw new RequestError(tr('无法识别图片内容，请检查图片格式。'))
    }
  }
  if (!layer) return
  const first = images[0]
  try {
    const bitmap = await createImageBitmap(layer)
    try {
      const { width, height } = bitmap
      if (markup && width * height > 16_777_216) {
        throw new RequestError(tr('标注不能超过 16,777,216 像素。'))
      }
      if (typeof first !== 'string') {
        const base = await createImageBitmap(first)
        const same = base.width === width && base.height === height
        base.close()
        if (!same) throw new RequestError(tr('遮罩或标注必须与第一张参考图尺寸一致。'))
      }
      // Read in horizontal strips to avoid another full-size uncompressed copy.
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = Math.min(128, height)
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) throw new RequestError(tr('无法检查透明区域。'))
        for (let y = 0; y < height; y += canvas.height) {
          const rows = Math.min(canvas.height, height - y)
          ctx.clearRect(0, 0, width, rows)
          ctx.drawImage(bitmap, 0, y, width, rows, 0, 0, width, rows)
          const { data } = ctx.getImageData(0, 0, width, rows)
          for (let i = 3; i < data.length; i += 4) if (data[i] === 0) return
        }
        throw new RequestError(tr('遮罩或标注图层需要包含完全透明的像素。'))
      }
    } finally {
      bitmap.close()
    }
  } catch (e) {
    if (e instanceof RequestError) throw e
    throw new RequestError(tr('无法读取参考图、遮罩或标注，请重新添加图片。'))
  }
}

export async function fileDataUrl(file: Blob): Promise<string> {
  if (typeof FileReader === 'undefined') {
    const bytes = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 16384)
      binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
    return 'data:' + file.type + ';base64,' + btoa(binary)
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reader.onabort = () => reject(new RequestError(tr('参考图读取失败，请重新选择。')))
    reader.readAsDataURL(file)
  })
}

export async function imageReference(ref: Reference) {
  if (typeof ref === 'string') {
    const problem = validateReference(ref)
    if (problem) throw new RequestError(problem)
    return ref.startsWith('file-') ? { file_id: ref } : { image_url: ref }
  }
  return { image_url: await fileDataUrl(ref) }
}

function decodeImage(data: Record<string, unknown>, format: Format) {
  const encoded = data.b64_json
  if (typeof encoded !== 'string' || !encoded) throw new RequestError(tr('OpenAI 未返回图片。'))
  const mime = format === 'svg' ? 'image/svg+xml' : 'image/' + format
  try {
    const binary = atob(encoded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    if (matches(bytes, mime)) return new Blob([bytes], { type: mime })
  } catch {
    /* Invalid base64. Never render or log the original payload. */
  }
  throw new RequestError(tr('返回的图片格式异常，无法显示。'))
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
  if (!res.body) throw new RequestError(tr('未收到图片数据。'))
  const { settings, onPreview } = options
  let previewCount = 0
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
      throw new RequestError(tr('预览数据不完整，连接可能已中断。'))
    }
    const type =
      item.type ??
      lines
        .find((l) => l.startsWith('event:'))
        ?.slice(6)
        .trim()
    if (item.error || type === 'error' || type === prefix + '.failed') throw apiError(200, item)
    if (type === prefix + '.partial_image') {
      // A damaged preview must not prevent delivery of the final image.
      let blob: Blob
      try {
        blob = decodeImage(item, settings.output_format)
      } catch {
        continue
      }
      onPreview(blob, natural(item.partial_image_index) ?? previewCount)
      previewCount++
    }
    if (type === prefix + '.completed')
      return readImages([item], settings, { ...readMeta(item), previews: previewCount })
  }
  throw new RequestError(tr('连接已结束，未收到最终图片。'))
}

export function imageSettings(s: Settings) {
  return {
    model: s.model,
    size: s.size,
    quality: s.quality,
    complexity: s.complexity,
    background: s.background,
    output_format: s.output_format,
    ...(s.moderation && { moderation: s.moderation }),
    ...(['jpeg', 'webp'].includes(s.output_format) && { output_compression: s.output_compression }),
    ...(s.output_format === 'gif' && {
      frame_count: s.frame_count,
      frame_duration_ms: Math.round(s.frame_duration_ms / 10) * 10,
    }),
  }
}

export function svgSettings(s: Settings) {
  if (s.output_format !== 'svg' || !s.svg_model) return {}
  return { svg: { model: s.svg_model, ...(s.svg_effort && { reasoning: { effort: s.svg_effort } }) } }
}

export async function imageResult(res: Response, settings: Settings) {
  const { payload, items } = await responseData(res)
  return readImages(items, settings, readMeta(payload))
}

export function generate(options: RequestOptions): Promise<Result> {
  const {
    settings: s,
    markup,
    mask,
    prompt,
    previous_request_id: previous,
    encrypted_edit_state: state,
  } = options
  const images = options.references ?? options.images
  return callApi(options, async (send) => {
    const problem = validate(s, prompt, images, markup, mask)
    if (problem) throw new RequestError(problem)
    if (previous && (!identifier(previous) || images.length || state)) {
      throw new RequestError(tr('云端续编请使用同项目已保存的请求编号，移除额外参考图或本地编辑状态。'))
    }
    if (
      state &&
      (typeof state !== 'string' ||
        state.length > 33_555_456 ||
        !images.length ||
        images.length > 2 ||
        s.n !== 1 ||
        !canStream(s) ||
        streaming(s) ||
        mask ||
        markup ||
        s.store)
    ) {
      throw new RequestError(
        tr(
          '本地续编需要上一轮原图与匹配的状态，至多加一张参考图。请选择单张 PNG、JPEG 或 WebP，关闭流式、标注、遮罩及云端保存。',
        ),
      )
    }
    await checkInputs(images, markup, mask)
    options.signal.throwIfAborted()
    const edit = !!images.length || !!previous
    const save = edit && s.store === true
    const fields = {
      ...imageSettings(s),
      prompt: prompt.trim(),
      n: s.n,
      ...(s.safety_identifier && { safety_identifier: s.safety_identifier }),
      ...(state && { encrypted_edit_state: state }),
      ...(streaming(s) && { stream: true, partial_images: previews(s) }),
    }
    const svg = svgSettings(s).svg
    let res: Response
    if (!edit) {
      res = await send('images/generations', JSON.stringify({ ...fields, svg }))
    } else if (!save && !previous && images.every((ref) => typeof ref !== 'string')) {
      const form = new FormData()
      for (const [name, value] of Object.entries(fields)) form.append(name, String(value))
      if (svg) {
        form.append('svg[model]', svg.model)
        if (svg.reasoning) form.append('svg[reasoning][effort]', svg.reasoning.effort)
      }
      images.forEach((file, i) =>
        form.append('image[]', file, 'reference-' + (i + 1) + '.' + file.type.slice(6)),
      )
      if (markup) form.append('markup', markup, 'markup.png')
      if (mask) form.append('mask', mask, 'mask.png')
      res = await send('images/edits', form)
    } else {
      // JSON Sunburst edits may otherwise be saved by default in eligible projects.
      res = await send(
        'images/edits',
        JSON.stringify({
          ...fields,
          svg,
          store: save,
          ...(previous
            ? { previous_request_id: previous }
            : { images: await Promise.all(images.map(imageReference)) }),
          ...(markup && { markup: await imageReference(markup) }),
          ...(mask && { mask: await imageReference(mask) }),
        }),
      )
    }
    let answer: Result
    if (streaming(s) && !res.headers.get('Content-Type')?.includes('application/json')) {
      answer = await streamResult(res, options, edit ? 'image_edit' : 'image_generation')
    } else {
      answer = await imageResult(res, s)
    }
    // Eligibility still depends on the user's organization and retention settings.
    answer.meta.stored = save && !!identifier(res.headers.get('x-request-id'))
    return answer
  })
}
