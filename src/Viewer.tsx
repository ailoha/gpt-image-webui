import { tr, language } from './i18n.ts'
import { useEffect, useState, useMemo, useRef, type ReactNode, type PointerEvent as Pointer } from 'react'
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Expand,
  Maximize,
  Minimize,
  Minus,
  Pause,
  Play,
  Plus,
  Scan,
  SlidersHorizontal,
} from 'lucide-react'
import { type Artwork, saveBlob, staticImage } from './studio'
import { bytesText, fullArtwork } from './gallery'
import { Modal, Picture } from './ui'
import { zipFiles } from './album'
import { alphaStats, gifFrames, rasterExport, svgColors, type Crop, type GifFrame } from './artTools'
import type { Usage } from './api'
import './portfolio.css'

type Props = {
  item?: Artwork
  items: Artwork[]
  sample: { title: string; url: string; prompt: string }
  step: (direction: number) => void
  onClose: () => void
  onSelect: (id: string) => void
  actions: ReactNode
  advanced: boolean
  notify: (msg: string) => void
}
type Size = { w: number; h: number }
type Offset = { x: number; y: number }
type Compare = '' | 'split' | 'slider' | 'hold'
const offset = { x: 0, y: 0 }
type Bounds = { width: number; height: number }
const safeZoom = (z: number) => Math.min(32, Math.max(0.005, z))
const choices = ['棋盘', '白色', '黑色', '自定'] as const
const fillStyles = { 棋盘: '', 白色: '#fff', 黑色: '#111', 自定: '' }

function CropEditor({
  blob,
  size,
  onCrop,
  onError,
}: {
  blob: Blob
  size: Size
  onCrop: (crop: Crop) => void
  onError: (s: string) => void
}) {
  const start: Crop = { x: 0, y: 0, w: size.w, h: size.h, width: size.w, height: size.h, format: 'png' }
  const [crop, setCrop] = useState(start)
  const [locked, setLocked] = useState(true)
  const [busy, setBusy] = useState(false)
  function set(next: Crop) {
    setCrop(next)
    onCrop(next)
  }
  function change(key: keyof Omit<Crop, 'format'>, value: number) {
    const next = { ...crop, [key]: value }
    if (locked && next.w && next.h) {
      if (key === 'width') next.height = Math.round((value * next.h) / next.w)
      if (key === 'height') next.width = Math.round((value * next.w) / next.h)
      if (key === 'w' || key === 'h') {
        next.width = next.w
        next.height = next.h
      }
    }
    set(next)
  }
  async function download() {
    try {
      setBusy(true)
      onError('')
      const result = await rasterExport(blob, crop)
      saveBlob(result, 'export-' + crop.width + 'x' + crop.height + '.' + crop.format)
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function center(ratio: number) {
    const w = Math.max(1, Math.round(Math.min(size.w, size.h * ratio))),
      h = Math.max(1, Math.round(Math.min(size.h, size.w / ratio)))
    set({
      ...crop,
      w,
      h,
      width: w,
      height: h,
      x: Math.floor((size.w - w) / 2),
      y: Math.floor((size.h - h) / 2),
    })
  }
  const fields = {
    x: tr('起点 X'),
    y: tr('起点 Y'),
    w: tr('裁切宽'),
    h: tr('裁切高'),
    width: tr('导出宽'),
    height: tr('导出高'),
  }
  return (
    <div className="stack art-controls">
      <div className="row wrap">
        <b>{tr('居中裁切')}</b>
        {['1:1', '3:4', '4:3', '9:16', '16:9'].map((r) => (
          <button
            className="secondary"
            key={r}
            onClick={() => {
              const [w, h] = r.split(':').map(Number)
              center(w / h)
            }}
          >
            {r}
          </button>
        ))}
        <button className="link" onClick={() => set(start)}>
          {tr('恢复原图')}
        </button>
      </div>
      <div className="art-numbers">
        {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
          <label key={k}>
            {fields[k]}
            <input
              aria-label={fields[k]}
              type="number"
              min={['x', 'y'].includes(k) ? 0 : 1}
              value={crop[k]}
              onChange={(e) => change(k, +e.target.value)}
            />
          </label>
        ))}
      </div>
      <div className="row wrap between">
        <label className="row">
          <input
            type="checkbox"
            checked={locked}
            onChange={(e) => {
              setLocked(e.target.checked)
              if (e.target.checked)
                set({ ...crop, height: Math.round((crop.width * crop.h) / Math.max(1, crop.w)) })
            }}
          />
          {tr('锁定导出比例')}
        </label>
        <select
          value={crop.format}
          aria-label={tr('导出格式')}
          onChange={(e) => set({ ...crop, format: e.target.value as Crop['format'] })}
        >
          {['png', 'jpeg', 'webp'].map((f) => (
            <option key={f} value={f}>
              {f.toUpperCase()}
            </option>
          ))}
        </select>
        <button className="primary" disabled={busy} onClick={() => void download()}>
          <Download />
          {tr('导出图片')}
        </button>
      </div>
      <small>{tr('裁切区域以原图像素为准。本地缩放不增加画面细节。JPEG 使用白色底。')}</small>
    </div>
  )
}

function GifEditor({
  blob,
  onFrame,
  onError,
}: {
  blob: Blob
  onFrame: (frame: Blob) => void
  onError: (s: string) => void
}) {
  const [rows, setRows] = useState<GifFrame[]>([])
  const [current, setCurrent] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const count = rows.length
  useEffect(() => {
    let active = true
    gifFrames(blob)
      .then((data) => {
        if (active) setRows(data)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [blob])
  useEffect(() => {
    if (!rows[current]) return
    onFrame(rows[current].blob)
    if (playing) {
      const t = setTimeout(() => setCurrent((n) => (n + 1) % count), rows[current].delay / speed)
      return () => clearTimeout(t)
    }
  }, [current, rows, playing, speed, count, onFrame])
  function seek(i: number) {
    setCurrent((count + i) % count)
    setPlaying(false)
  }
  async function all() {
    setBusy(true)
    try {
      saveBlob(
        await zipFiles(
          rows.map((f, i) => ({ name: 'frame-' + String(i + 1).padStart(2, '0') + '.png', blob: f.blob })),
        ),
        'gif-frames.zip',
      )
    } catch {
      onError(tr('无法打包全部帧，请尝试单帧下载'))
    } finally {
      setBusy(false)
    }
  }
  if (failed) return <p role="alert">{tr('无法在本机逐帧解析，请先下载 GIF 原图。')}</p>
  if (!count) return <small>{tr('正在读取动画…')}</small>
  return (
    <div className="stack art-controls">
      <div className="row wrap">
        <button className="icon" aria-label={tr('上一帧')} onClick={() => seek(current - 1)}>
          <ChevronLeft />
        </button>
        <button
          className="icon"
          aria-label={playing ? tr('暂停动画') : tr('播放动画')}
          onClick={() => setPlaying(!playing)}
        >
          {playing ? <Pause /> : <Play />}
        </button>
        <button className="icon" aria-label={tr('下一帧')} onClick={() => seek(current + 1)}>
          <ChevronRight />
        </button>
        <span>
          {current + 1} / {count}
        </span>
        <input
          className="fill"
          aria-label={tr('动画进度')}
          type="range"
          min={0}
          max={count - 1}
          value={current}
          onChange={(e) => seek(+e.target.value)}
        />
        <select aria-label={tr('播放倍速')} value={speed} onChange={(e) => setSpeed(+e.target.value)}>
          {[0.25, 0.5, 1, 2, 4].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
      </div>
      <div className="row wrap">
        <small className="fill">
          {tr('本帧 ')}
          {rows[current].delay}
          {tr(' ms · 全长 ')}
          {rows.reduce((n, r) => n + r.delay, 0) / 1000}
          {tr(' 秒')}
        </small>
        <button
          className="secondary"
          onClick={() => saveBlob(rows[current].blob, 'frame-' + (current + 1) + '.png')}
        >
          {tr('保存本帧')}
        </button>
        <button disabled={busy} className="primary" onClick={() => void all()}>
          {tr('导出全部帧')}
        </button>
      </div>
    </div>
  )
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setError(false)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setError(true)
    }
  }
  return (
    <button className="link" onClick={() => void copy()}>
      {copied ? <Check /> : <Copy />}
      {error ? tr('复制失败，请手动复制') : copied ? tr('已复制') : label}
    </button>
  )
}

function SvgEditor({
  item,
  onResult,
  onError,
  edits,
  setEdits,
}: {
  item: Artwork
  onResult: (b?: Blob) => void
  onError: (s: string) => void
  edits: Record<string, string>
  setEdits: (edits: Record<string, string>) => void
}) {
  const [original, setOriginal] = useState('')
  const [safe, setSafe] = useState('')
  const [raw, setRaw] = useState(false)
  const [color, setColor] = useState('')
  useEffect(() => {
    let active = true
    item.blob.text().then((xml) => {
      if (active) {
        setSafe(xml)
        setColor(svgColors(xml).colors[0] || '')
      }
    })
    item.rawSvg?.text().then((xml) => {
      if (active) setOriginal(xml)
    })
    return () => {
      active = false
    }
  }, [item.blob, item.rawSvg])
  const changed = useMemo(() => (safe ? svgColors(safe, edits) : undefined), [safe, edits])
  const palette = useMemo(() => (safe ? svgColors(safe).colors : []), [safe])
  useEffect(() => {
    if (!changed) return
    let active = true
    staticImage(new Blob([changed.xml], { type: 'image/svg+xml' }))
      .then((blob) => {
        if (active) onResult(blob)
      })
      .catch(() => {
        if (active) onError(tr('无法生成安全预览'))
      })
    return () => {
      active = false
    }
  }, [changed, onResult, onError])
  const code = raw ? original : changed?.xml || ''
  return (
    <div className="stack art-controls">
      {palette.length > 0 && (
        <div className="row wrap">
          <label>{tr('替换颜色')}</label>
          <select aria-label={tr('要替换的颜色')} value={color} onChange={(e) => setColor(e.target.value)}>
            {palette.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {color && (
            <input
              aria-label={tr('新的颜色')}
              type="color"
              value={edits[color] || (/^#[0-9a-f]{6}$/i.test(color) ? color : '#111111')}
              onChange={(e) => setEdits({ ...edits, [color]: e.target.value })}
            />
          )}
          <button className="link" onClick={() => setEdits({})}>
            {tr('重置配色')}
          </button>
          <button
            className="secondary"
            disabled={!code}
            onClick={() =>
              saveBlob(new Blob([changed?.xml || ''], { type: 'image/svg+xml' }), 'edited.svg')
            }
          >
            {tr('下载配色版')}
          </button>
        </div>
      )}
      <div className="row wrap between">
        <label className="row">
          <input
            disabled={!original}
            type="checkbox"
            checked={raw}
            onChange={(e) => setRaw(e.target.checked)}
          />
          {tr('查看原始 SVG 源码')}
        </label>
        <CopyButton label={tr('复制源码')} text={code} />
      </div>
      <textarea aria-label={tr('SVG 源码')} value={code} readOnly rows={5} />
      <small>{tr('网页只渲染清理后的静态图形。修改配色后切换到「裁切与导出」可另存为 PNG。')}</small>
      {raw && item.rawSvg && (
        <button
          className="secondary"
          onClick={() => {
            if (
              confirm(
                tr('原始 SVG 未经安全清理。仅在可信的离线工具中检查，避免直接在浏览器打开。确认下载？'),
              )
            )
              saveBlob(item.rawSvg!, 'original.svg')
          }}
        >
          {tr('下载未经清理的原始 SVG')}
        </button>
      )}
    </div>
  )
}
const format = (s?: string) => s?.replace('x', ' × ')
function Tokens({ usage, title }: { usage?: Usage; title: string }) {
  if (!usage) return null
  const input = usage.input_tokens_details,
    out = usage.output_tokens_details
  const values: Record<string, number | undefined> = {
    输入: usage.input_tokens,
    文字输入: input?.text_tokens,
    图片输入: input?.image_tokens,
    缓存输入: usage.cached_tokens ?? input?.cached_tokens,
    缓存图片: usage.cached_tokens_details?.cached_image_tokens,
    缓存文本: usage.cached_tokens_details?.cached_text_tokens,
    输出: usage.output_tokens,
    图片输出: out?.image_tokens,
    文本输出: out?.text_tokens,
    推理:
      out?.reasoning_tokens ??
      ('reasoning_tokens' in usage ? (usage.reasoning_tokens as number) : undefined),
    合计: usage.total_tokens,
  }
  return (
    <div>
      <b>{title}</b>
      <div className="art-data">
        {Object.entries(values)
          .filter(([, v]) => v != null)
          .map(([k, v]) => (
            <span key={k}>
              {tr(k)} <strong>{v?.toLocaleString(language())}</strong>
            </span>
          ))}
      </div>
    </div>
  )
}
function RenderingCost({ item }: { item: Artwork }) {
  const usage = item.meta?.usage
  const total = item.meta?.imageCost ?? item.batchCost
  if (total === undefined || !usage) return null
  const text = usage.input_tokens_details?.text_tokens,
    image = usage.input_tokens_details?.image_tokens,
    output = usage.output_tokens
  if (text == null || image == null || output == null) return null
  const cache = usage.cached_tokens_details
  const ct = cache?.cached_text_tokens ?? 0,
    ci = cache?.cached_image_tokens ?? 0
  const inputText = (text - ct) * 5 + ct * 1.25,
    inputImage = (image - ci) * 8 + ci * 2,
    render = output * 30
  const breakdown = [inputText, inputImage, render]
  if (Math.abs(inputText + inputImage + render - total * 1e6) > 0.01 || breakdown.some((n) => n < 0))
    return null
  const dollars = (n: number) => '$' + (n / 1e6).toFixed(7).replace(/0{1,5}$/, '')
  return (
    <div>
      <b>{tr('本批图像费用估算')}</b>
      <div className="art-data">
        {[tr('文本输入'), tr('图片输入'), tr('图片输出'), tr('图像阶段合计')].map((name, i) => (
          <span key={name}>
            {name} <strong>{dollars([...breakdown, total * 1e6][i])}</strong>
          </span>
        ))}
      </div>
    </div>
  )
}
function Metadata({ item, size }: { item: Artwork; size: Size }) {
  const m = item.meta,
    s = item.settings
  const request: Record<string, unknown> = {
    模型: s.model,
    尺寸: format(s.size),
    画质: s.quality,
    复杂度: s.complexity,
    格式: s.output_format.toUpperCase(),
    背景: s.background,
    数量: s.n,
    压缩: s.output_format === 'webp' || s.output_format === 'jpeg' ? s.output_compression : null,
    审核: s.moderation || 'auto',
    流式:
      s.n === 1 &&
      s.output_format !== 'gif' &&
      s.output_format !== 'svg' &&
      (s.stream ?? s.partial_images > 0)
        ? tr('开启')
        : tr('停用'),
    'SVG 编写模型': (s.output_format === 'svg' && s.svg_model) || null,
    编写推理: (s.output_format === 'svg' && s.svg_effort) || null,
    动画帧: s.output_format === 'gif' ? s.frame_count + tr(' 帧 × ') + s.frame_duration_ms + ' ms' : null,
  }
  const actual: Record<string, unknown> = {
    模型: m?.model,
    返回尺寸: format(m?.size),
    像素: size.w && size.h && item.settings.output_format !== 'svg' ? size.w + ' × ' + size.h : null,
    画质: m?.quality,
    背景: m?.background,
    格式: m?.output_format,
    预览数: m?.previews,
    文件大小: bytesText(item.blob.size),
    完成时间: new Date(m?.created ? m.created * 1000 : item.created).toLocaleString(language()),
    耗时: item.durationMs == null ? null : (item.durationMs / 1000).toFixed(1) + tr(' 秒'),
    对话主模型: m?.mainModel,
    对话操作: m?.action,
    'SVG 编写模型': m?.svg_usage?.model,
    编辑状态: item.editState ? tr('已配对') : undefined,
    已请求云端保存: s.store ? tr('是') : undefined,
    'API 存储续编': m?.stored ? tr('可用') : undefined,
    预览请求:
      s.partial_images > 0 &&
      s.stream !== false &&
      s.n === 1 &&
      s.output_format !== 'gif' &&
      s.output_format !== 'svg'
        ? s.partial_images
        : undefined,
    请求编号: m?.requestId,
    本地编号: m?.clientId || item.batchId,
    响应编号: m?.responseId,
  }
  return (
    <div className="stack art-meta">
      {(
        [
          [tr('请求参数'), request],
          [tr('生成结果'), actual],
        ] as const
      ).map(([label, list]) => (
        <div key={label}>
          <b>{label}</b>
          <div className="art-data">
            {Object.entries(list)
              .filter(([, v]) => v != null)
              .map(([k, v]) => (
                <span key={k}>
                  {tr(k)} <strong>{String(v)}</strong>
                </span>
              ))}
          </div>
        </div>
      ))}
      <Tokens usage={m?.usage} title={tr('图片生成 Token')} />
      <Tokens usage={m?.svg_usage} title={tr('SVG 编写 Token')} />
      <Tokens usage={m?.mainUsage} title={tr('对话主模型 Token')} />
      <RenderingCost item={item} />
      {m?.revisedPrompt && (
        <div>
          <b>{tr('对话工具改写后的提示词')}</b>
          <p>{m.revisedPrompt}</p>
        </div>
      )}
      {m?.usage && (
        <small>
          {tr('整批用量只统计一次。按标准单价估算，实际费用以 OpenAI 账单为准。')}
          {m.mainUsage || m.svg_usage ? tr('主模型和 SVG 编写费用另计。') : ''}
        </small>
      )}
      <div className="row wrap">
        <CopyButton
          text={JSON.stringify({ ...s, safety_identifier: undefined }, null, 2)}
          label={tr('复制参数')}
        />
        {m?.requestId && <CopyButton text={m.requestId} label={tr('复制请求编号')} />}
        <button
          className="link"
          onClick={() =>
            saveBlob(
              new Blob(
                [
                  JSON.stringify(
                    { prompt: item.prompt, settings: { ...s, safety_identifier: undefined }, result: m },
                    null,
                    2,
                  ),
                ],
                { type: 'application/json' },
              ),
              'settings.json',
            )
          }
        >
          {tr('导出参数 JSON')}
        </button>
      </div>
    </div>
  )
}

function branch(item: Artwork, items: Artwork[]) {
  const index = new Map(items.map((a) => [a.id, a]))
  const children = new Map<string, Artwork[]>()
  for (const art of items)
    if (art.parentId) children.set(art.parentId, [...(children.get(art.parentId) || []), art])
  const seen = new Set<string>()
  let root = item
  while (root.parentId && index.has(root.parentId) && !seen.has(root.id)) {
    seen.add(root.id)
    root = index.get(root.parentId)!
  }
  const family: { a: Artwork; depth: number }[] = []
  const visit = [{ a: root, depth: 0 }]
  seen.clear()
  while (visit.length) {
    const entry = visit.pop()!
    if (seen.has(entry.a.id)) continue
    seen.add(entry.a.id)
    family.push(entry)
    for (const child of children.get(entry.a.id) || []) visit.push({ a: child, depth: entry.depth + 1 })
  }
  return family
}
function Canvas({ item, items, sample, advanced, onSelect, step, actions }: Props) {
  const [size, setSize] = useState<Size>({ w: 0, h: 0 })
  const [zoom, setZoom] = useState(0)
  const [pan, setPan] = useState(offset)
  const [full, setFull] = useState(false)
  const [bounds, setBounds] = useState<Bounds>({ width: 0, height: 0 })
  const [mode, setMode] = useState<Compare>('')
  const [divider, setDivider] = useState(50)
  const [hold, setHold] = useState(false)
  const [panel, setPanel] = useState('')
  const [warning, setWarning] = useState('')
  const [gifFrame, setFrame] = useState<Blob>()
  const [vector, setVector] = useState<Blob>()
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [crop, setCrop] = useState<Crop>()
  const [bg, setBg] = useState<(typeof choices)[number]>('棋盘')
  const [custom, setCustom] = useState('#ebd9c1')
  const [transparency, setAlpha] = useState('')
  const [color, setColor] = useState('')
  const sampleCanvas = useRef<HTMLCanvasElement | null>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const viewbox = useRef<HTMLDivElement>(null)
  const currentImage = useRef<HTMLImageElement | null>(null)
  const [before, setBefore] = useState<Blob>()
  const reference = item?.references?.[0] ?? item?.images?.[0]
  const source = reference instanceof File ? reference : undefined
  const others = items.filter((a) => a.id !== item?.id)
  const [compare, setCompare] = useState(
    source ? '_src' : others.find((a) => a.id === item?.parentId)?.id || others[0]?.id || '',
  )
  const available = !!source || !!others.length
  const versions = useMemo(() => (item ? branch(item, items) : []), [item, items])
  const pointers = useRef(new Map<number, Offset>())
  const kind = item?.settings.output_format
  const shown = (panel === '动画逐帧' ? gifFrame : null) || vector || item?.blob || sample.url
  const split = mode === 'split' && !!before
  const side = bounds.width / (split ? 2 : 1)
  const fit = size.w && size.h ? Math.min(side / size.w, bounds.height / size.h, 1) : 1
  const scale = zoom || fit
  const bill = item?.batchCost ?? item?.meta?.imageCost
  const pixelSize = size.w + 'x' + size.h
  function normalize() {
    setPan(offset)
    setZoom(0)
  }
  function magnify(z: number, p: Offset = offset, delta: Offset = offset) {
    const next = safeZoom(z),
      factor = next / scale
    setZoom(next)
    setPan((prev) => ({
      x: (prev.x - p.x) * factor + p.x + delta.x,
      y: (prev.y - p.y) * factor + p.y + delta.y,
    }))
  }
  function fullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => setFull(false))
      return
    }
    if (full) {
      setFull(false)
      return
    }
    const el = viewbox.current
    if (!el?.requestFullscreen) {
      setFull(true)
      return
    }
    void el
      .requestFullscreen()
      .then(() => setFull(true))
      .catch(() => setFull(true))
  }
  useEffect(() => {
    const change = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', change)
    const view = viewport.current!
    const resize = () => setBounds({ width: view.clientWidth, height: view.clientHeight })
    const observer = new ResizeObserver(resize)
    observer.observe(view)
    resize()
    return () => {
      observer.disconnect()
      document.removeEventListener('fullscreenchange', change)
    }
  }, [])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (document.querySelectorAll('dialog[open]').length > 1) return
      if ((e.target as HTMLElement).matches('input,textarea,select') || e.metaKey || e.ctrlKey) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        step(e.key === 'ArrowLeft' ? -1 : 1)
      }
      if (e.key === '0') normalize()
    }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  }, [step])
  useEffect(() => {
    let active = true
    setBefore(undefined)
    if (!mode || !compare) return
    const other = items.find((a) => a.id === compare)
    if (compare === '_src') setBefore(source)
    else if (other)
      fullArtwork(other)
        .then((a) => {
          if (active) setBefore(a.blob)
        })
        .catch(() => {
          if (active) setWarning(tr('无法读取对比图'))
        })
    return () => {
      active = false
    }
  }, [compare, mode, source, items])
  useEffect(() => {
    let active = true
    if (item && (kind === 'webp' || kind === 'png'))
      alphaStats(item.blob)
        .then(({ empty, partial, total }) => {
          if (active)
            setAlpha(
              !empty && !partial
                ? item.settings.background === 'transparent'
                  ? tr('未检测到透明像素')
                  : tr('完全不透明')
                : tr('透明像素 ') + (((empty + partial) * 100) / total).toFixed(2) + '%',
            )
        })
        .catch(() => {})
    return () => {
      active = false
    }
  }, [item?.blob, kind, item?.settings.background])
  function center(x: number, y: number) {
    const bounds = viewport.current!.getBoundingClientRect()
    return { x: ((x - bounds.left) % side) - side / 2, y: y - bounds.top - bounds.height / 2 }
  }
  useEffect(() => {
    const el = viewport.current!
    function wheel(e: WheelEvent) {
      e.preventDefault()
      if (!side) return
      magnify(scale * Math.exp(-Math.sign(e.deltaY) * 0.18), center(e.clientX, e.clientY))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  function move(e: Pointer<HTMLDivElement>) {
    const image = currentImage.current
    const pts = pointers.current
    if (pts.has(e.pointerId)) {
      const old = pts.get(e.pointerId)!
      const other = [...pts.entries()].find(([id]) => id !== e.pointerId)?.[1]
      const current = { x: e.clientX, y: e.clientY }
      const dx = current.x - old.x,
        dy = current.y - old.y
      pts.set(e.pointerId, current)
      if (other) {
        const ratio =
          Math.hypot(current.x - other.x, current.y - other.y) /
          Math.max(1, Math.hypot(old.x - other.x, old.y - other.y))
        magnify(scale * ratio, center((old.x + other.x) / 2, (old.y + other.y) / 2), {
          x: dx / 2,
          y: dy / 2,
        })
      } else setPan((v) => ({ x: v.x + dx, y: v.y + dy }))
    } else if (advanced && image && image.naturalWidth) {
      const box = image.getBoundingClientRect()
      const x = Math.floor((e.clientX - box.left) / scale),
        y = Math.floor((e.clientY - box.top) / scale)
      if (x < 0 || y < 0 || x >= size.w || y >= size.h) {
        setColor('')
        return
      }
      const c = (sampleCanvas.current ??= document.createElement('canvas'))
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      try {
        ctx.clearRect(0, 0, 1, 1)
        ctx.drawImage(image, x, y, 1, 1, 0, 0, 1, 1)
        const rgb = ctx.getImageData(0, 0, 1, 1).data
        setColor(
          '#' +
            Array.from(rgb.slice(0, rgb[3] === 255 ? 3 : 4), (v) => v.toString(16).padStart(2, '0'))
              .join('')
              .toUpperCase(),
        )
      } catch {
        setColor('')
      }
    }
  }
  function changePanel(p: string) {
    const next = panel === p ? '' : p
    setWarning('')
    setPanel(next)
    setCrop(undefined)
    if (mode || next === '裁切与导出') {
      setMode('')
      normalize()
    }
    if (next !== '动画逐帧') setFrame(undefined)
  }
  function layer(src: Blob | string, main: boolean) {
    return (
      <div
        className="art-plane"
        style={{
          width: size.w || undefined,
          height: size.h || undefined,
          transform:
            'translate(-50%, -50%) translate(' + pan.x + 'px, ' + pan.y + 'px) scale(' + scale + ')',
        }}
      >
        <Picture
          src={src}
          alt={main ? (item ? tr('作品原图') : sample.title) : tr('对比图')}
          onLoad={
            main
              ? (e) => {
                  const img = e.currentTarget
                  currentImage.current = img
                  setSize({ w: img.naturalWidth, h: img.naturalHeight })
                }
              : undefined
          }
        />
        {main && crop && (
          <div
            className="art-crop"
            style={{ left: crop.x, top: crop.y, width: crop.w, height: crop.h, borderWidth: 1.5 / scale }}
          />
        )}
      </div>
    )
  }
  const compareNames = { split: tr('并排'), slider: tr('滑动'), hold: tr('按住查看') } as const
  const panels = item
    ? [
        '生成信息',
        ...(available ? ['对比'] : []),
        ...(versions.length > 1 ? ['版本历史'] : []),
        ...(advanced
          ? kind === 'gif'
            ? ['动画逐帧']
            : ['裁切与导出', ...(kind === 'svg' ? ['SVG 源码'] : [])]
          : []),
      ]
    : []
  return (
    <div className="detail art-detail">
      <div ref={viewbox} className={'art-view' + (full ? ' full' : '')}>
        <div
          className="art-stage"
          ref={viewport}
          style={{ background: bg === '自定' ? custom : fillStyles[bg] || undefined }}
          onDoubleClick={() => (zoom ? normalize() : magnify(1))}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
          }}
          onPointerMove={move}
          onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
          onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
          onPointerUp={(e) => pointers.current.delete(e.pointerId)}
        >
          <div className="art-layer" style={{ left: split ? '50%' : 0 }}>
            {layer(shown, true)}
          </div>
          {before && mode && (
            <div
              className="art-layer"
              style={{
                right: split ? '50%' : 0,
                clipPath: mode === 'slider' ? 'inset(0 ' + (100 - divider) + '% 0 0)' : undefined,
                visibility: mode === 'hold' && !hold ? 'hidden' : 'visible',
                background: bg === '自定' ? custom : fillStyles[bg] || undefined,
              }}
            >
              {layer(before, false)}
            </div>
          )}
          {mode === 'slider' && before && <i className="art-seam" style={{ left: divider + '%' }} />}
          {mode && before && (
            <>
              <small className="art-stamp">{mode === 'hold' && !hold ? tr('当前') : '对比'}</small>
              {mode !== 'hold' && <small className="art-stamp right">{tr('当前')}</small>}
            </>
          )}
          {color && <small className="art-pixel">{color}</small>}
        </div>
        <div className="row wrap between art-bar">
          <div className="row wrap">
            <button className="icon" title={tr('适应窗口')} aria-label={tr('适应窗口')} onClick={normalize}>
              <Scan />
            </button>
            <button className="icon" aria-label={tr('缩小')} onClick={() => magnify(scale / 1.3)}>
              <Minus />
            </button>
            <select aria-label={tr('缩放比例')} value="" onChange={(e) => magnify(+e.target.value)}>
              <option value="" disabled>
                {Math.round(scale * 100)}%
              </option>
              {[0.25, 0.5, 1, 2, 4, 8].map((n) => (
                <option key={n} value={n}>
                  {n * 100}%
                </option>
              ))}
            </select>
            <button className="icon" aria-label={tr('放大')} onClick={() => magnify(scale * 1.3)}>
              <Plus />
            </button>
            <button
              className="icon"
              title={tr('原始尺寸')}
              aria-label={tr('原始尺寸')}
              onClick={() => {
                setPan(offset)
                setZoom(1)
              }}
            >
              <Maximize />
            </button>
          </div>
          <div className="row">
            <select
              aria-label={tr('查看背景')}
              value={bg}
              onChange={(e) => setBg(e.target.value as typeof bg)}
            >
              {choices.map((c) => (
                <option key={c} value={c}>
                  {tr('{0}背景', tr(c))}
                </option>
              ))}
            </select>
            {bg === '自定' && (
              <input
                type="color"
                aria-label={tr('背景颜色')}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
            )}
            <button
              className="icon"
              title={full ? tr('退出全屏') : tr('全屏查看')}
              aria-label={full ? tr('退出全屏') : tr('全屏查看')}
              onClick={fullscreen}
            >
              {full ? <Minimize /> : <Expand />}
            </button>
          </div>
        </div>
        {mode && (
          <div className="art-controls art-compare">
            <select aria-label={tr('对比图')} value={compare} onChange={(e) => setCompare(e.target.value)}>
              {source && <option value="_src">{tr('原始参考图')}</option>}
              {others.map((a, i) => (
                <option key={a.id} value={a.id}>
                  {a.id === item?.parentId ? tr('上一版 · ') : i + 1 + ' · '}
                  {(a.title || a.prompt).slice(0, 35)}
                </option>
              ))}
            </select>
            <div className="row wrap">
              {(Object.keys(compareNames) as (keyof typeof compareNames)[]).map((k) => (
                <button
                  className="secondary"
                  key={k}
                  aria-pressed={mode === k}
                  onClick={() => {
                    setMode(k)
                    normalize()
                  }}
                >
                  {compareNames[k]}
                </button>
              ))}
              <button
                className="link"
                onClick={() => {
                  setMode('')
                  setPanel('')
                  normalize()
                }}
              >
                {tr('结束')}
              </button>
            </div>
            {mode === 'slider' && (
              <input
                type="range"
                aria-label={tr('对比图分界')}
                min="0"
                max="100"
                value={divider}
                onChange={(e) => setDivider(+e.target.value)}
              />
            )}
            {mode === 'hold' && (
              <button
                className="secondary"
                style={{ touchAction: 'none' }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  setHold(true)
                }}
                onPointerUp={() => setHold(false)}
                onLostPointerCapture={() => setHold(false)}
                onKeyDown={(e) => {
                  if (e.key === ' ') setHold(true)
                }}
                onKeyUp={() => setHold(false)}
                onBlur={() => setHold(false)}
              >
                {tr('按住显示对比图')}
              </button>
            )}
            <small>{tr('两图同步缩放和平移。比例不同的对比图按当前画幅对齐。')}</small>
          </div>
        )}
      </div>
      <div className="row between art-info">
        <span className="muted">
          {kind?.toUpperCase()}
          {kind ? ' · ' : ''}
          {kind === 'svg'
            ? tr('矢量图')
            : size.w
              ? (kind === 'gif' ? tr('每帧 ') : '') + format(pixelSize) + ' px'
              : ''}
          {item ? ' · ' + bytesText(item.blob.size) : ''}
          {bill != null
            ? (item?.batchCost != null ? tr(' · 本批约 $') : tr(' · 图像阶段约 $')) + bill.toFixed(5)
            : ''}
          {transparency ? ' · ' + transparency : ''}
        </span>
        <div className="row">
          <button className="icon" aria-label={tr('上一个')} onClick={() => step(-1)}>
            <ChevronLeft />
          </button>
          <button className="icon" aria-label={tr('下一个')} onClick={() => step(1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      {item && (
        <div className="row wrap art-tabs">
          {panels.map((p) => (
            <button
              className="secondary"
              aria-pressed={panel === p}
              key={p}
              onClick={() => {
                changePanel(p)
                if (p === '对比') {
                  setMode(mode ? '' : 'slider')
                  normalize()
                } else setMode('')
              }}
            >
              {p === '对比' ? <ArrowLeftRight /> : p === '生成信息' ? <SlidersHorizontal /> : null}
              {tr(p)}
            </button>
          ))}
        </div>
      )}
      {warning && (
        <p className={warning === tr('图片已复制') ? 'muted' : 'danger'} role="status">
          {warning}
        </p>
      )}
      {panel === '生成信息' && item && <Metadata item={item} size={size} />}
      {panel === '版本历史' && (
        <div className="art-tree">
          {versions.map(({ a, depth }) => (
            <button
              key={a.id}
              aria-pressed={a.id === item?.id}
              style={{ paddingLeft: Math.min(depth, 8) * 14 + 8 }}
              onClick={() => onSelect(a.id)}
            >
              <Picture src={a.thumb || a.blob} lazy />
              <span>{a.title || a.prompt}</span>
              <small>{new Date(a.created).toLocaleDateString(language())}</small>
            </button>
          ))}
        </div>
      )}
      {panel === '裁切与导出' && item && size.w > 0 && (
        <CropEditor size={size} blob={vector || item.blob} onCrop={setCrop} onError={setWarning} />
      )}
      {panel === '动画逐帧' && item && (
        <GifEditor blob={item.blob} onFrame={setFrame} onError={setWarning} />
      )}
      {panel === 'SVG 源码' && item && (
        <SvgEditor
          item={item}
          onResult={setVector}
          onError={setWarning}
          edits={edits}
          setEdits={setEdits}
        />
      )}
      <p>{item?.prompt || sample.prompt}</p>
      <div className="row wrap between">
        <div className="row wrap">
          <CopyButton text={item?.prompt || sample.prompt} label={tr('复制提示词')} />
          {item && (
            <button
              className="link"
              onClick={async () => {
                try {
                  const type = 'image/png'
                  const blob =
                    item.blob.type === type
                      ? item.blob
                      : rasterExport(gifFrame || vector || item.blob, {
                          x: 0,
                          y: 0,
                          w: size.w,
                          h: size.h,
                          width: size.w,
                          height: size.h,
                          format: 'png',
                        })
                  await navigator.clipboard.write([new ClipboardItem({ [type]: blob })])
                  setWarning(tr('图片已复制'))
                } catch {
                  setWarning(tr('浏览器未允许复制图片，请使用下载。'))
                }
              }}
            >
              {tr('复制图片')}
            </button>
          )}
        </div>
        {actions}
      </div>
    </div>
  )
}
export default function Viewer(props: Props) {
  return (
    <Modal
      title={props.item?.title || (props.item ? tr('作品详情') : props.sample.title)}
      onClose={props.onClose}
      wide
    >
      <Canvas key={props.item?.id || props.sample.url} {...props} />
    </Modal>
  )
}
