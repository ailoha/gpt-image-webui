// GPT Image 2.6 still image limits. GIFs have a separate frame budget.
export const step = 16
export const maxEdge = 3840
export const minPixels = 655_360
export const maxPixels = 8_294_400
export const maxAspect = 3

export function sizeError(size: string, gif: boolean) {
  if (size === 'auto') return ''
  if (typeof size !== 'string' || !/^[1-9]\d{0,3}x[1-9]\d{0,3}$/.test(size)) {
    return '请输入有效的宽度和高度，如 1536 × 1024。'
  }
  const [w, h] = size.split('x').map(Number)
  if (w % step || h % step) return '宽度和高度都需要是 16 的倍数。'
  if (w > maxEdge || h > maxEdge) return '宽度和高度均不能超过 3840 像素。'
  if (!gif) {
    if (w > h * maxAspect || h > w * maxAspect) return '宽高比须介于 1:3 与 3:1 之间。'
    if (w * h < minPixels || w * h > maxPixels) return '总像素数须介于 655,360 与 8,294,400 之间。'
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
]
export type Ratio = (typeof ratios)[number]
export const pretty = (size: string) => size.replace('x', ' × ')
export const landscape4K = '3840x2160'
export const portrait4K = '2160x3840'
