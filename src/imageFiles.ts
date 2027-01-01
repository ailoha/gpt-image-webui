import { tr } from './i18n.ts'
export function png(canvas: HTMLCanvasElement, type = 'image/png', quality = 0.97) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (file) => (file ? resolve(file) : reject(new Error(tr('浏览器无法导出图片，请缩小尺寸。')))),
      type,
      quality,
    ),
  )
}

function drawing(width: number, height: number) {
  if (!width || !height || width * height > 16_777_216)
    throw new Error(tr('画布过大。请将输出调整到 1,677 万像素以内。'))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error(tr('浏览器无法创建画布。'))
  return ctx
}

export async function metadataFree(image: File, edge?: number) {
  const source = await createImageBitmap(image)
  try {
    const scale = edge ? Math.min(edge / Math.max(source.width, source.height), 1) : 1
    const ctx = drawing(
      Math.max(1, Math.round(scale * source.width)),
      Math.max(1, Math.round(scale * source.height)),
    )
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, ctx.canvas.width, ctx.canvas.height)
    const converted = await png(ctx.canvas, image.type)
    if (converted.size >= 50_000_000) throw new Error(tr('重编码后文件超过 50 MB，请缩小图片。'))
    return new File([converted], 'clean.' + converted.type.slice(6), { type: converted.type })
  } finally {
    source.close()
  }
}

// Mask alpha 255 keeps the source, 0 accepts the edit. Blend partial edge coverage
// in premultiplied space so a transparent source remains transparent outside.
export function mergePixels(src: Uint8ClampedArray, mask: Uint8ClampedArray, out: Uint8ClampedArray) {
  for (let i = 0; i < src.length; i += 4) {
    const keep = mask[i + 3]
    if (!keep) continue
    if (keep === 255) {
      out[i] = src[i]
      out[i + 1] = src[i + 1]
      out[i + 2] = src[i + 2]
      out[i + 3] = src[i + 3]
      continue
    }
    const first = src[i + 3] * keep
    const last = out[i + 3] * (255 - keep)
    const alpha = first + last
    if (alpha > 0) for (let j = i; j < i + 3; j++) out[j] = (src[j] * first + out[j] * last) / alpha
    out[i + 3] = alpha / 255
  }
}

export async function preserveOutside(image: File, mask: File, output: Blob): Promise<Blob> {
  const bitmaps: ImageBitmap[] = []
  try {
    for (const file of [image, mask, output]) bitmaps.push(await createImageBitmap(file))
    const [base, coverage, edited] = bitmaps
    const { width, height } = base
    if (bitmaps.some((bitmap) => bitmap.width !== width || bitmap.height !== height))
      throw new Error(tr('返回尺寸与首图不同，无法严格保留未选区域。'))
    const ctx = drawing(width, height)
    const buffer = drawing(width, Math.min(height, 128))
    ctx.drawImage(edited, 0, 0)
    for (let y = 0; y < height; y += 128) {
      const count = Math.min(height - y, 128)
      const read = (src: ImageBitmap) => {
        buffer.clearRect(0, 0, width, count)
        buffer.drawImage(src, 0, y, width, count, 0, 0, width, count)
        return buffer.getImageData(0, 0, width, count).data
      }
      const pixels = ctx.getImageData(0, y, width, count)
      mergePixels(read(base), read(coverage), pixels.data)
      ctx.putImageData(pixels, 0, y)
    }
    return await png(ctx.canvas)
  } finally {
    for (const bitmap of bitmaps) bitmap.close()
  }
}
