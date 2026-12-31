import { tr } from './i18n.ts'
import { fullArtwork, pack, unpack } from './gallery'
import { defaults, staticImage, type Artwork } from './studio'
import { validateReference, type ApiMeta, type Usage } from './api'
import { projectName } from './storage'

const marker = projectName + '/artworks/v1\n'
const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']

export async function backup(items: Artwork[]) {
  const parts: BlobPart[] = [marker]
  for (const item of items) {
    const data = await fullArtwork(item)
    const row = await pack({ ...data, thumb: undefined, lazy: undefined })
    const size = new ArrayBuffer(4)
    if (row.size > 0xffffffff) throw Error(tr('单件作品过大'))
    new DataView(size).setUint32(0, row.size)
    parts.push(size, row)
  }
  return new Blob(parts, { type: 'application/octet-stream' })
}
const finite = (n?: number) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined)
const str = (s?: string) => (typeof s === 'string' ? s : undefined)
const stringList = (v?: string[]) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : undefined)
function safeUsage(usage?: Usage) {
  if (!usage) return
  const i = usage.input_tokens_details,
    o = usage.output_tokens_details
  return {
    cached_tokens: finite(usage.cached_tokens),
    cached_tokens_details: {
      cached_image_tokens: finite(usage.cached_tokens_details?.cached_image_tokens),
      cached_text_tokens: finite(usage.cached_tokens_details?.cached_text_tokens),
    },
    input_tokens: finite(usage.input_tokens),
    output_tokens: finite(usage.output_tokens),
    total_tokens: finite(usage.total_tokens),
    input_tokens_details: {
      text_tokens: finite(i?.text_tokens),
      image_tokens: finite(i?.image_tokens),
      cached_tokens: finite(i?.cached_tokens),
    },
    output_tokens_details: {
      text_tokens: finite(o?.text_tokens),
      image_tokens: finite(o?.image_tokens),
      reasoning_tokens: finite(o?.reasoning_tokens),
    },
  }
}
function safeMeta(m?: ApiMeta): ApiMeta | undefined {
  if (!m) return
  return {
    requestId: str(m.requestId),
    clientId: str(m.clientId),
    model: str(m.model),
    quality: str(m.quality),
    size: str(m.size),
    background: str(m.background),
    output_format: str(m.output_format),
    created: finite(m.created),
    usage: safeUsage(m.usage),
    svg_usage: m.svg_usage && {
      ...safeUsage(m.svg_usage),
      reasoning_tokens: finite(m.svg_usage.reasoning_tokens),
      model: str(m.svg_usage.model),
    },
    action: m.action === 'auto' || m.action === 'edit' || m.action === 'generate' ? m.action : undefined,
    revisedPrompt: str(m.revisedPrompt),
    imageCost: finite(m.imageCost),
    previews: finite(m.previews),
    stored: m.stored === true,
    responseId: str(m.responseId),
    text: str(m.text),
    mainModel: str(m.mainModel),
    mainUsage: safeUsage(m.mainUsage),
  }
}
function rasterFile(v: unknown): v is File {
  return v instanceof File && allowed.slice(0, 3).includes(v.type)
}
async function validateRecord(row: Artwork): Promise<Artwork> {
  if (
    !row ||
    !str(row.id) ||
    !/^[\w-]{1,128}$/.test(row.id) ||
    typeof row.prompt !== 'string' ||
    typeof row.settings !== 'object' ||
    !row.settings ||
    !(row.blob instanceof Blob) ||
    !allowed.includes(row.blob.type) ||
    finite(row.created) === undefined ||
    row.created > 8.64e15
  )
    throw Error(tr('作品内容无效'))
  const settings = {
    ...defaults,
    ...Object.fromEntries(
      Object.entries(defaults)
        .filter(([k, v]) => typeof row.settings[k as keyof typeof defaults] === typeof v)
        .map(([k]) => [k, row.settings[k as keyof typeof defaults]]),
    ),
  }
  if (row.settings.stream === undefined) settings.stream = settings.partial_images > 0
  const format = row.blob.type === 'image/svg+xml' ? 'svg' : row.blob.type.slice(6)
  if (
    format !== settings.output_format ||
    !['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'].includes(settings.model)
  )
    throw Error(tr('作品格式不匹配'))
  const references = Array.isArray(row.references) ? row.references : undefined
  if (
    references &&
    (references.length > 16 ||
      references.some((file) => (typeof file === 'string' ? !!validateReference(file) : !rasterFile(file))))
  )
    throw Error(tr('参考图格式不匹配'))
  const blob = await staticImage(row.blob)
  return {
    id: row.id,
    created: row.created,
    blob,
    settings,
    prompt: row.prompt,
    edited: !!row.edited,
    starred: !!row.starred,
    rawSvg:
      format === 'svg' && row.rawSvg instanceof Blob && row.rawSvg.type === 'image/svg+xml'
        ? row.rawSvg
        : undefined,
    meta: safeMeta(row.meta),
    batchId: str(row.batchId),
    batchCost: finite(row.batchCost),
    durationMs: finite(row.durationMs),
    title: str(row.title),
    tags: stringList(row.tags),
    folder: str(row.folder),
    parentId: str(row.parentId),
    originProject: str(row.originProject),
    editState: str(row.editState),
    strictMask: !!row.strictMask,
    mask: rasterFile(row.mask) ? row.mask : undefined,
    markup: rasterFile(row.markup) ? row.markup : undefined,
    images: Array.isArray(row.images) ? row.images.filter(rasterFile) : undefined,
    references,
    roles: stringList(row.roles),
  }
}
export async function restoreBackup(blob: Blob, existing: Artwork[]) {
  if ((await blob.slice(0, marker.length).text()) !== marker) throw Error(tr('备份版本不匹配'))
  const records: Artwork[] = []
  const ids = new Set(existing.map((a) => a.id))
  let pos = marker.length
  while (pos < blob.size) {
    const len = new DataView(await blob.slice(pos, pos + 4).arrayBuffer()).getUint32(0)
    pos += 4
    if (len < 6 || pos + len > blob.size) throw Error(tr('文件不完整'))
    const record = await validateRecord(await unpack<Artwork>(blob.slice(pos, pos + len)))
    if (!ids.has(record.id)) {
      records.push(record)
      ids.add(record.id)
    }
    pos += len
  }
  return records
}
export async function zipFiles(files: { name: string; blob: Blob }[]) {
  const { Zip, ZipPassThrough } = await import('fflate')
  const output: Blob[] = []
  return new Promise<Blob>((resolve, reject) => {
    const zip = new Zip((error, bytes, final) => {
      if (error) {
        reject(error)
        return
      }
      output.push(new Blob([new Uint8Array(bytes)]))
      if (final) resolve(new Blob(output, { type: 'application/zip' }))
    })
    async function run() {
      for (const f of files) {
        const writer = new ZipPassThrough(f.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_'))
        zip.add(writer)
        const reader = f.blob.stream().getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          writer.push(value, false)
        }
        writer.push(new Uint8Array(), true)
      }
      zip.end()
    }
    run().catch(reject)
  })
}
export async function imagesZip(items: Artwork[]) {
  const files = []
  for (const item of items) {
    const base = (item.title || projectName).slice(0, 64)
    files.push({
      name:
        String(files.length + 1).padStart(3, '0') +
        '-' +
        base +
        '-' +
        item.id.slice(0, 8) +
        '.' +
        item.settings.output_format,
      blob: (await fullArtwork(item)).blob,
    })
  }
  return zipFiles(files)
}
