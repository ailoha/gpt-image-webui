import { tr } from './i18n.ts'
// Keep small local edits as multipart. Large references are uploaded only after
// consent and only to the same authenticated app, never directly to a provider.
const directLimit = 4_250_000
const chunk = 3_500_000
const bytes = (s: string) => new Blob([s]).size
export const webHeaders = { 'X-Image-WebUI': '1' }
export const writeOptions: RequestInit = {
  method: 'POST',
  redirect: 'error',
  credentials: 'same-origin',
  referrerPolicy: 'same-origin',
  cache: 'no-store',
}

export class TransferError extends Error {
  status?: number
  code?: string
  param?: string
  requestId?: string
}

async function transferError(res: Response) {
  const { error } = (await res.json().catch(() => null)) ?? {}
  const code = error?.code
  const login = code === 'login_required'
  if (login) window.dispatchEvent(new Event('session-expired'))
  const message = login
    ? tr('登录已过期，请重新登录。')
    : res.status === 413
      ? tr('请求体积过大，请减少参考图或压缩图片。')
      : res.status === 429
        ? tr('请求过于频繁，请稍后再试。')
        : /^upload_(create|file|part|complete)$/.test(code) && (res.status === 401 || res.status === 403)
          ? tr('文件上传未获授权，请管理员检查站点密钥和项目文件权限。未提交生图请求。')
          : tr('参考图上传未完成，未提交生图请求。请检查错误详情后重试。')
  const failure = new TransferError(message)
  failure.status = res.status
  if (
    typeof code === 'string' &&
    /^(upload_(create|part|complete|file|failed)|staging_failed|login_required|bad_input|request_too_large|too_many_requests|background_unavailable)$/.test(
      code,
    )
  )
    failure.code = code
  if (
    typeof error?.param === 'string' &&
    /^(purpose|filename|mime_type|bytes|data|part_ids|expires_after(\.(seconds|anchor))?)$/.test(
      error.param,
    )
  )
    failure.param = error.param
  const id = res.headers.get('x-request-id')
  if (id && /^req_[a-zA-Z0-9_-]{1,100}$/.test(id) && !/sk-/i.test(id)) failure.requestId = id
  return failure
}
function binaryUrl(url: string) {
  const sep = url.indexOf(',')
  const content = atob(url.slice(sep + 1))
  const data = new Uint8Array(content.length)
  for (let i = 0; i < content.length; i++) data[i] = content.charCodeAt(i)
  return new Blob([data], { type: url.slice(5, url.indexOf(';')) })
}
type Ref = { image_url?: string; file_id?: string; upload_id?: string; type?: string; detail?: string }
type Media = { target: Ref; source: Blob | string; size: number }
function fromForm(body: FormData, media: Media[]) {
  const images: Ref[] = []
  const fields: Record<string, unknown> = { store: false, images }
  const svg: { model?: string; reasoning?: { effort: string } } = {}
  for (const [k, v] of body) {
    if (typeof v !== 'string') {
      const target: Ref = {}
      media.push({ target, source: v, size: v.size })
      if (k === 'image[]') images.push(target)
      else fields[k] = target
    } else if (k === 'svg[model]') svg.model = v
    else if (k === 'svg[reasoning][effort]') svg.reasoning = { effort: v }
    else if (['n', 'partial_images', 'frame_count', 'frame_duration_ms', 'output_compression'].includes(k))
      fields[k] = Number(v)
    else if (k === 'stream') fields[k] = v === 'true'
    else fields[k] = v
  }
  if (svg.model) fields.svg = svg
  return fields
}
export async function prepare(
  body: string | FormData,
  signal: AbortSignal,
  receipts: string[],
  publicSite = false,
  privateUploads = false,
  clientId?: string,
) {
  const media: Media[] = []
  let fields: Record<string, unknown>
  if (typeof body === 'string') {
    if (body.length <= directLimit && bytes(body) <= directLimit) return body
    fields = JSON.parse(body, (_k, v) => {
      if (typeof v?.image_url === 'string' && v.image_url.startsWith('data:image/')) {
        media.push({ target: v, source: v.image_url, size: v.image_url.length })
      }
      return v
    })
  } else {
    let total = 0
    body.forEach((v) => {
      total += 512 + (typeof v === 'string' ? bytes(v) : v.size)
    })
    if (total <= directLimit) return body
    fields = fromForm(body, media)
  }
  const tooBig = tr('编辑状态或文字过大，请改用普通编辑或缩短对话。')
  const original = typeof body === 'string' ? bytes(body) : bytes(JSON.stringify(fields))
  if (
    !media.length ||
    original - media.reduce((s, x) => s + (typeof x.source === 'string' ? x.size : 0), 0) > directLimit
  )
    throw new TransferError(tooBig)
  signal.throwIfAborted()
  if (publicSite) throw new TransferError(tr('公开站点不支持分片上传。请在参考图管理中缩小图片后重试。'))
  // Bound server reassembly while fitting any three supported local images.
  const stage =
    privateUploads &&
    media.reduce((total, { source }) => {
      if (typeof source !== 'string') return total + source.size
      const padding = source.endsWith('==') ? 2 : source.endsWith('=') ? 1 : 0
      return total + Math.floor((source.length - source.indexOf(',') - 1) * 0.75) - padding
    }, 0) <= 150_000_000
  if (
    !window.confirm(
      stage
        ? tr(
            '图片总大小超出直接上传限制。允许将原图分片暂存到本站私有存储，再按原尺寸提交给 OpenAI？用完即请求删除，另设一天自动到期。',
          )
        : tr(
            '本次图片超出直接上传限制。允许将所需原图分片上传至 OpenAI 临时文件，再按原尺寸处理？完成后会请求删除，文件设为 1 小时到期。需要项目文件权限。取消后可在参考图管理中缩小图片。',
          ),
    )
  )
    throw new TransferError(tr('已取消大图上传，未请求生图。'))
  let remaining = original
  for (const { source, target, size } of media.sort((a, b) => b.size - a.size)) {
    if (typeof source === 'string' && remaining <= directLimit) break
    const file = typeof source === 'string' ? binaryUrl(source) : source
    if (typeof source === 'string') remaining -= size - 256
    let cursor = ''
    const slot = receipts.length
    for (let off = 0; off < file.size; off += chunk) {
      // Materialize only this part. A file-backed Blob slice with a nonzero
      // offset can reach the server empty through a WebKit request interceptor.
      const part = await file.slice(off, off + chunk).arrayBuffer()
      if (part.byteLength !== Math.min(chunk, file.size - off))
        throw new TransferError(tr('图片分片未完成。'))
      signal.throwIfAborted()
      const res = await fetch(stage ? '/api/studio?op=stage' : '/api/studio?op=upload', {
        ...writeOptions,
        signal,
        headers: {
          ...webHeaders,
          'Content-Type': file.type,
          'X-Image-Bytes': String(file.size),
          ...(clientId && { 'X-Client-Request-Id': clientId }),
          ...(cursor && { 'X-Image-Part': cursor }),
        },
        body: part,
      })
      if (!res.ok) throw await transferError(res)
      const info = await res.json()
      if (info.receipt) receipts[slot] = info.receipt
      if (off + chunk < file.size) {
        if (!info.next) throw new TransferError(tr('图片分片未完成。'))
        cursor = info.next
      } else {
        if (!info.receipt || !(stage ? info.upload_id : info.file_id))
          throw new TransferError(tr('图片上传未返回文件编号。'))
        if (stage) target.upload_id = info.upload_id
        else target.file_id = info.file_id
        delete target.image_url
      }
    }
  }
  const json = JSON.stringify(fields)
  if (bytes(json) > directLimit) throw new TransferError(tooBig)
  return json
}

export async function release(receipts: string[]) {
  if (!receipts.length) return
  try {
    const res = await fetch('/api/studio?op=release', {
      ...writeOptions,
      headers: { ...webHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(receipts),
      signal: AbortSignal.timeout(15000),
      keepalive: true,
    })
    if (res.ok) return
  } catch {
    /* Expiry also applies if the browser goes away. */
  }
  window.dispatchEvent(new Event('cleanup-pending'))
}
