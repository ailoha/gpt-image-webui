import { tr } from './i18n.ts'
// GPT Image 2.6 still image limits. GIFs have a separate frame budget.
export const step = 16
export const maxEdge = 3840
export const minPixels = 655_360
export const maxPixels = 8_294_400
export const maxAspect = 3

export function sizeError(size: string, gif: boolean) {
  if (size === 'auto') return ''
  if (typeof size !== 'string' || !/^[1-9]\d{0,3}x[1-9]\d{0,3}$/.test(size)) {
    return tr('请输入有效的宽度和高度，如 1536 × 1024。')
  }
  const [w, h] = size.split('x').map(Number)
  if (w % step || h % step) return tr('宽度和高度都需要是 16 的倍数。')
  if (w > maxEdge || h > maxEdge) return tr('宽度和高度均不能超过 3840 像素。')
  if (!gif) {
    if (w > h * maxAspect || h > w * maxAspect) return tr('宽高比须介于 1:3 与 3:1 之间。')
    if (w * h < minPixels || w * h > maxPixels) return tr('总像素数须介于 655,360 与 8,294,400 之间。')
  }
  return ''
}

// Derive all exact integer sizes from a reduced ratio. Both edges advance
// together in multiples of 16, so the maximum never crops or rounds the ratio.
function scaleSize(w: number, h: number, edge: number) {
  const scale = step * Math.floor(Math.min(edge / Math.max(w, h), Math.sqrt(maxPixels / (w * h))) / step)
  return w * h * scale * scale >= minPixels ? w * scale + 'x' + h * scale : ''
}

export function ratioOf(size: string) {
  if (size === 'auto' || !/^[1-9]\d{0,3}x[1-9]\d{0,3}$/.test(size)) return ''
  const [w, h] = size.split('x').map(Number)
  let a = w,
    b = h
  while (b) [a, b] = [b, a % b]
  return w / a + ':' + h / a
}

export function largestSize(size: string) {
  const ratio = ratioOf(size)
  if (!ratio) return ''
  const [w, h] = ratio.split(':').map(Number)
  if (Math.max(w, h) > maxAspect * Math.min(w, h)) return ''
  return scaleSize(w, h, maxEdge)
}

export const levels = ['standard', 'high', 'ultra', 'maximum'] as const
export const labels = { standard: '标准', high: '高清', ultra: '超清', maximum: '最高' }

function preset(w: number, h: number, standardEdge: number) {
  const standard = scaleSize(w, h, standardEdge)
  const frameScale = step * Math.floor(512 / step / Math.max(w, h))
  return {
    name: w + ':' + h,
    standard,
    high: scaleSize(w, h, 2048),
    ultra: scaleSize(w, h, 2560),
    maximum: scaleSize(w, h, maxEdge),
    // GIF presets are starting points only, not a guarantee of frame budget.
    gif: w * frameScale + 'x' + h * frameScale,
  }
}

export const ratios = [
  preset(1, 1, 1024),
  preset(3, 2, 1536),
  preset(2, 3, 1536),
  preset(16, 9, 1536),
  preset(9, 16, 1536),
  preset(4, 3, 1152),
  preset(3, 4, 1152),
  preset(5, 4, 1280),
  preset(4, 5, 1280),
  preset(3, 1, 1536),
  preset(1, 3, 1536),
  preset(7, 3, 1568),
  preset(3, 7, 1568),
  preset(2, 1, 1536),
  preset(1, 2, 1536),
  preset(8, 5, 1536),
  preset(5, 8, 1536),
  preset(3, 5, 1440),
  preset(5, 3, 1440),
  preset(7, 5, 1344),
  preset(5, 7, 1344),
  preset(12, 17, 1360),
]
export type Ratio = (typeof ratios)[number]
export const pretty = (size: string) => size.replace('x', ' × ')
export const landscape4K = '3840x2160'
export const portrait4K = '2160x3840'

// Keep the aspect of an imported photograph within one grid step where possible.
// Walk one dimension only. At a given width the valid heights form an interval.
export function fitSize(width: number, height: number, max = false) {
  if (![width, height].every((n) => Number.isFinite(n) && n > 0)) return ''
  const ratio = Math.max(1 / maxAspect, Math.min(maxAspect, width / height))
  const area = max ? maxPixels : Math.max(minPixels, Math.min(maxPixels, width * height))
  const h = Math.min(maxEdge, maxEdge / ratio, Math.sqrt(area / ratio))
  const w = h * ratio
  let score = Infinity
  let best = ''
  for (let x = step; x <= maxEdge; x += step) {
    const low = Math.ceil(Math.max(minPixels / x, x / maxAspect) / step) * step
    const high = Math.floor(Math.min(maxPixels / x, x * maxAspect, maxEdge) / step) * step
    if (low > high) continue
    const y = Math.max(low, Math.min(high, Math.round(h / step) * step))
    const distance = ((x - w) / w) ** 2 + ((y - h) / h) ** 2
    if (distance < score) {
      score = distance
      best = x + 'x' + y
    }
  }
  return best
}

export const aspectLabels: Record<string, string> = {
  '7:3': '21:9',
  '3:7': '9:21',
  '8:5': '16:10',
  '5:8': '10:16',
  '12:17': '≈ A4',
}
export const scenes = [
  ['电脑壁纸', '3840x2160'],
  ['手机壁纸', '2160x3840'],
  ['头像', '1024x1024'],
  ['电商主图', '2048x2048'],
  ['小红书封面', '1536x2048'],
  ['竖屏短视频', '1152x2048'],
  ['公众号封面（近似）', '2256x960'],
  ['YouTube 缩略图', '2048x1152'],
  ['PPT 背景', '2560x1440'],
  ['海报', '1536x2304'],
  ['书籍封面', '1440x2400'],
  ['A4 竖版（近似）', '2304x3264'],
]
