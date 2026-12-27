import { galleryDatabase, projectName, storageKeys } from './storage'
import type { Settings } from './api'
import DOMPurify from 'dompurify'

export const defaults: Settings = {
  model: 'gpt-image-2.6-flare',
  size: '1024x1024',
  quality: 'high',
  complexity: 'high',
  background: 'auto',
  output_format: 'png',
  output_compression: 95,
  svg_model: '',
  n: 1,
  partial_images: 0,
  frame_count: 9,
  frame_duration_ms: 200,
}

export const samples = [
  [
    'whale',
    '云海鲸游',
    '一头巨大的蓝鲸漂浮在夏日的云海中，身穿红衣的旅人站在开满野花的草坡上仰望。远山层叠，阳光穿透云隙，日系动画电影质感，清透而明亮的蓝绿色调，宽阔的横向构图。',
  ],
  [
    'tram',
    '驶向夏天',
    '樱花盛开的海滨小镇，一辆橙红色复古电车沿着坡道驶来。远处是碧蓝的海面，夕阳洒在老屋和轨道上，35mm 胶片摄影，细腻颗粒，温暖怀旧。',
  ],
  [
    'glass',
    '折光之形',
    '一整条透明玻璃丝带扭转成流畅的三叶结，悬浮在浅紫色摄影棚中。粉紫、冰蓝与暖橙色光线在玻璃内折射，细致的焦散光斑，极简三维艺术渲染。',
  ],
  [
    'cat',
    '星际来客',
    '一只神情自信的橘猫身穿精密的米白色宇航服，透过圆形玻璃头盔望向镜头。深蓝星空，金色轮廓光，细碎星光倒映在玻璃上，电影级写实特写。',
  ],
  [
    'perfume',
    '琥珀时刻',
    '一瓶黑色圆盖的琥珀色香水立在砂岩台座上，左侧摆着半颗血橙。强烈的午后日光透过玻璃，在陶土橙色背景投下棕榈叶影，高端香氛广告摄影，无文字。',
  ],
  [
    'mountain',
    '远山入墨',
    '层叠的青绿山峦隐没在水墨烟岚中，一轮朱红的太阳悬在山谷上方。平静水面有一叶小舟，近处松枝与山石，宣纸肌理，传统中国山水画，留白克制，无题字。',
  ],
].map(([file, title, prompt]) => ({ url: '/examples/' + file + '.webp', title, prompt }))

export type Artwork = {
  id: string
  created: number
  prompt: string
  settings: Settings
  blob: Blob
  edited: boolean
  starred: boolean
  batchCost?: number
}
export const prefs = {
  get(name: string) {
    try {
      return localStorage.getItem(name)
    } catch {
      return null
    }
  },
  set(name: string, value?: string) {
    try {
      if (value === undefined) localStorage.removeItem(name)
      else localStorage.setItem(name, value)
      return true
    } catch {
      return false
    }
  },
}
export function restoreSettings(): Settings {
  try {
    const data = JSON.parse(prefs.get(storageKeys.settings) || '{}')
    return Object.fromEntries(
      Object.entries(defaults).map(([key, value]) => [
        key,
        typeof data[key] === typeof value ? data[key] : value,
      ]),
    ) as Settings
  } catch {
    return { ...defaults }
  }
}

let connection: Promise<IDBDatabase> | undefined
function db() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(galleryDatabase, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('gallery', { keyPath: 'id' })
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  }))
}

export async function readGallery(): Promise<Artwork[]> {
  const connection = await db()
  return new Promise((resolve, reject) => {
    const request = connection.transaction('gallery').objectStore('gallery').getAll()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve((request.result as Artwork[]).sort((a, b) => b.created - a.created))
  })
}

export async function updateGallery(operation: (store: IDBObjectStore) => void) {
  const connection = await db()
  return new Promise<void>((resolve, reject) => {
    const tx = connection.transaction('gallery', 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    operation(tx.objectStore('gallery'))
  })
}

export async function staticImage(blob: Blob) {
  if (blob.type !== 'image/svg+xml') return blob
  // Use <img> only. Strip active content, network references and CSS from downloaded SVGs as well.
  const xml = DOMPurify.sanitize(await blob.text(), {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['style', 'image', 'a', 'foreignObject', 'use', 'animate', 'set', 'animateTransform'],
    FORBID_ATTR: ['href', 'xlink:href', 'style'],
  })
  const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
  const root = doc.documentElement
  if (root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg')
    throw new Error('SVG 格式不正确，已停止载入。')
  for (const element of doc.querySelectorAll('*'))
    for (const attr of [...element.attributes]) {
      if (/url\s*\(/i.test(attr.value) && !/^url\(#[\w.-]+\)$/.test(attr.value))
        element.removeAttributeNode(attr)
    }
  return new Blob([new XMLSerializer().serializeToString(root)], { type: blob.type })
}

export function download(item: Artwork) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(item.blob)
  a.href = url
  a.download = projectName + '-' + item.id.slice(0, 8) + '.' + item.settings.output_format
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
export const isRaster = (blob: Blob) => ['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)
export const dollars = (amount: number) => '$' + amount.toFixed(4).replace(/0{1,2}$/, '')
