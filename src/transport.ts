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

export class TransferError extends Error {}
function binaryUrl(url: string) {
  const sep = url.indexOf(',')
  const content = atob(url.slice(sep + 1))
  const data = new Uint8Array(content.length)
  for (let i = 0; i < content.length; i++) data[i] = content.charCodeAt(i)
  return new Blob([data], { type: url.slice(5, url.indexOf(';')) })
}
type Ref = { image_url?: string; file_id?: string; type?: string; detail?: string }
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
  if (
    !window.confirm(
      tr(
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
    for (let off = 0; off < file.size; off += chunk) {
      const res = await fetch('/api/studio?op=upload', {
        ...writeOptions,
        signal,
        headers: {
          ...webHeaders,
          'Content-Type': file.type,
          'X-Image-Bytes': String(file.size),
          ...(cursor && { 'X-Image-Part': cursor }),
        },
        body: file.slice(off, off + chunk),
      })
      if (res.status === 401) window.dispatchEvent(new Event('session-expired'))
      if (!res.ok)
        throw new TransferError(
          tr('大图上传未完成。请检查登录状态和 OpenAI 文件上传权限，或先在参考图管理中缩小图片。'),
        )
      const info = await res.json()
      if (off + chunk < file.size) {
        if (!info.next) throw new TransferError(tr('图片分片未完成。'))
        cursor = info.next
      } else {
        if (!info.file_id || !info.receipt) throw new TransferError(tr('图片上传未返回文件编号。'))
        target.file_id = info.file_id
        delete target.image_url
        receipts.push(info.receipt)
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
