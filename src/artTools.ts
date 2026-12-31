import { tr } from './i18n.ts'
import { imageElement } from './gallery'

export async function alphaStats(blob: Blob) {
  const img = await imageElement(blob)
  const w = img.naturalWidth,
    h = img.naturalHeight
  if (w * h > 32_000_000) throw Error(tr('图片过大'))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = Math.min(h, 128)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  let empty = 0,
    partial = 0
  for (let y = 0; y < h; y += 128) {
    const rows = Math.min(h - y, 128)
    ctx.clearRect(0, 0, w, rows)
    ctx.drawImage(img, 0, -y)
    const pixels = ctx.getImageData(0, 0, w, rows).data
    for (let i = 3; i < pixels.length; i += 4)
      if (pixels[i] === 0) empty++
      else if (pixels[i] < 255) partial++
  }
  return { empty, partial, total: w * h }
}

export function canvasBlob(canvas: HTMLCanvasElement, type = 'image/png') {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob && blob.type === type
          ? resolve(blob)
          : reject(Error(tr('此浏览器无法导出该格式，请缩小尺寸或使用 PNG'))),
      type,
      0.96,
    ),
  )
}
export type GifFrame = { blob: Blob; delay: number }
export async function gifFrames(blob: Blob): Promise<GifFrame[]> {
  const { parseGIF, decompressFrame } = await import('gifuct-js')
  const parsed = parseGIF(await blob.arrayBuffer())
  const { width: w, height: h } = parsed.lsd
  const frames = parsed.frames.filter((f) => 'image' in f)
  if (!frames.length || frames.length > 64 || w * h * frames.length > 100_000_000)
    throw Error(tr('GIF 帧数或尺寸过大，无法在浏览器逐帧查看。'))
  const canvas = document.createElement('canvas')
  const patch = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const output: GifFrame[] = []
  for (const part of frames) {
    const { width, height, left, top } = part.image.descriptor
    if (!width || !height || left + width > w || top + height > h) throw Error(tr('GIF 帧尺寸异常'))
    const frame = decompressFrame(part, parsed.gct, true)
    const saved = frame.disposalType === 3 ? ctx.getImageData(0, 0, w, h) : undefined
    patch.width = width
    patch.height = height
    const patchCtx = patch.getContext('2d')!
    patchCtx.putImageData(new ImageData(new Uint8ClampedArray(frame.patch), width, height), 0, 0)
    ctx.drawImage(patch, left, top)
    output.push({ blob: await canvasBlob(canvas), delay: frame.delay || 100 })
    if (frame.disposalType === 2) ctx.clearRect(left, top, width, height)
    else if (saved) ctx.putImageData(saved, 0, 0)
  }
  return output
}
export type Crop = {
  x: number
  y: number
  w: number
  h: number
  width: number
  height: number
  format: 'png' | 'jpeg' | 'webp'
}
export async function rasterExport(blob: Blob, crop: Crop) {
  const img = await imageElement(blob)
  const { x, y, w, h, width, height, format } = crop
  if (
    ![x, y, w, h, width, height].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    w < 1 ||
    h < 1 ||
    x + w > img.naturalWidth ||
    y + h > img.naturalHeight ||
    width < 1 ||
    height < 1 ||
    width > 16384 ||
    height > 16384 ||
    width * height > 33_554_432
  )
    throw Error(tr('请检查裁切区域和输出尺寸。导出单边最多 16384，总像素最多 3355 万。'))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  if (format === 'jpeg') {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, x, y, w, h, 0, 0, width, height)
  return canvasBlob(canvas, 'image/' + format)
}
const paint = ['fill', 'stroke', 'stop-color', 'flood-color', 'color']
export function svgColors(xml: string, replace?: Record<string, string>) {
  const document = new DOMParser().parseFromString(xml, 'image/svg+xml')
  const colors = new Set<string>()
  for (const node of document.querySelectorAll('*'))
    for (const prop of paint) {
      const c = node.getAttribute(prop)
      if (!c || !CSS.supports('color', c) || /var\(|currentcolor|inherit|transparent/i.test(c)) continue
      colors.add(c)
      if (replace && Object.hasOwn(replace, c) && /^#[a-f0-9]{6}$/i.test(replace[c]))
        node.setAttribute(prop, replace[c])
    }
  return { xml: new XMLSerializer().serializeToString(document.documentElement), colors: [...colors] }
}
