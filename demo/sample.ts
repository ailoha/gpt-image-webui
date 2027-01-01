import type { Settings } from '../src/api'
import { tr } from '../src/i18n'
import { png } from '../src/imageFiles'
import { sizeError } from '../src/resolution'
import { defaults, samples, type Artwork } from '../src/studio'

// Deliberately accepts only an existing gallery sample and output options, never the user's draft.
export async function previewSample(
  sample: (typeof samples)[number],
  settings: Settings,
): Promise<Artwork> {
  if (!samples.includes(sample) || sizeError(settings.size, false))
    throw new Error('Invalid sample or size')
  const image = new Image()
  image.src = sample.url
  await image.decode()
  const { naturalWidth: sw, naturalHeight: sh } = image
  const [width, height] = settings.size === 'auto' ? [sw, sh] : settings.size.split('x').map(Number)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  const scale = Math.max(width / sw, height / sh)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, (width - sw * scale) / 2, (height - sh * scale) / 2, sw * scale, sh * scale)
  const blob = await png(canvas, 'image/' + settings.output_format, settings.output_compression / 100)
  // Browsers without a WebP encoder fall back to PNG. Label downloads with their actual format.
  const output_format = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpeg' : 'png'
  return {
    id: crypto.randomUUID(),
    created: Date.now(),
    title: tr('示例预览') + ' · ' + sample.title,
    prompt: sample.prompt,
    blob,
    settings: {
      ...defaults,
      model: settings.model,
      size: settings.size,
      quality: settings.quality,
      output_compression: settings.output_compression,
      output_format,
    },
    actualSize: width + 'x' + height,
    edited: false,
    starred: false,
  }
}
