import { tr } from './i18n.ts'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Brush,
  Check,
  Eraser,
  Undo2,
  Redo2,
  X,
  ZoomIn,
  ZoomOut,
  Move,
  PenLine,
  MousePointer2,
  RectangleHorizontal,
  Circle,
  Type,
  Download,
  Upload,
} from 'lucide-react'
import { png } from './imageFiles'
import './markup.css'

type Props = {
  image: File
  initial?: File
  mask?: boolean
  onApply: (overlay?: File) => void
  onClose: () => void
}

const tools = [
  ['pen', '画笔', PenLine],
  ['erase', '橡皮擦', Eraser],
  ['rect', '矩形', RectangleHorizontal],
  ['oval', '椭圆', Circle],
  ['arrow', '箭头', MousePointer2],
  ['text', '文字', Type],
  ['move', '平移', Move],
] as const

type Tool = (typeof tools)[number][0]
type Stroke = {
  tool: Tool
  color: string
  width: number
  path: Path2D
  x: number
  y: number
  text: string
}
type Step = Stroke | 'clear' | 'invert' | 'all' | { image: HTMLImageElement }

const inks = [
  ['红色', '#ff364c'],
  ['黄色', '#ffd42a'],
  ['绿色', '#06c994'],
  ['蓝色', '#367aff'],
]
const accent = inks[0][1]

function paint(ctx: CanvasRenderingContext2D, stroke: Step, mask: boolean) {
  const { width, height } = ctx.canvas
  ctx.save()
  if (typeof stroke === 'string' || 'image' in stroke) {
    if (stroke !== 'invert') ctx.clearRect(0, 0, width, height)
    if (stroke === 'invert' || stroke === 'all' || (typeof stroke !== 'string' && mask)) {
      ctx.fillStyle = accent
      if (stroke === 'invert') ctx.globalCompositeOperation = 'xor'
      ctx.fillRect(0, 0, width, height)
    }
    if (typeof stroke !== 'string') {
      if (mask) ctx.globalCompositeOperation = 'destination-out'
      ctx.drawImage(stroke.image, 0, 0)
    }
  } else {
    if (stroke.tool === 'erase') ctx.globalCompositeOperation = 'destination-out'
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.lineWidth = stroke.width
    ctx.strokeStyle = ctx.fillStyle = mask ? accent : stroke.color
    if (stroke.tool === 'text') {
      ctx.font = 'bold ' + stroke.width * 5 + 'px sans-serif'
      ctx.textBaseline = 'middle'
      ctx.fillText(stroke.text, stroke.x, stroke.y)
    } else if (mask && (stroke.tool === 'oval' || stroke.tool === 'rect')) ctx.fill(stroke.path)
    else ctx.stroke(stroke.path)
  }
  ctx.restore()
}

function point(event: PointerEvent<HTMLCanvasElement>) {
  const target = event.currentTarget
  const rect = target.getBoundingClientRect()
  return {
    x: ((event.clientX - rect.left) * target.width) / rect.width,
    y: ((event.clientY - rect.top) * target.height) / rect.height,
    scale: target.width / rect.width,
  }
}

// Test both for a transparent area and actual markings, even after erasure.
function alphaRange(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas
  let max = 0,
    min = 255
  for (let y = 0; y < height; y += 16) {
    const { data } = ctx.getImageData(0, y, width, Math.min(16, height - y))
    for (let i = 3; i < data.length; i += 4) {
      max = Math.max(max, data[i])
      min = Math.min(min, data[i])
    }
    if (max === 255 && min === 0) break
  }
  return { min, max }
}

// Use two linear-time box filters for cross-browser feathering, including on
// browsers without Canvas filter support. Keep solid regions fully selected.
function featherAlpha(image: ImageData, radius: number) {
  const { width, height, data } = image
  const values = new Uint8ClampedArray(width * height)
  for (let i = 0; i < values.length; i++) values[i] = data[i * 4 + 3]
  const scratch = new Uint8ClampedArray(Math.max(width, height))
  function blur(rows: number, count: number, start: number, step: number) {
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < count; i++) scratch[i] = values[j * start + i * step]
      let sum = 0
      const sample = (i: number) => scratch[Math.max(0, Math.min(count - 1, i))]
      for (let i = -radius; i <= radius; i++) sum += sample(i)
      for (let i = 0; i < count; i++) {
        values[j * start + i * step] = sum / (2 * radius + 1)
        sum += sample(i + radius + 1) - sample(i - radius)
      }
    }
  }
  blur(height, width, width, 1)
  blur(width, height, 1, width)
  for (let i = 0; i < values.length; i++) data[i * 4 + 3] = values[i]
}

export default function Markup({ image, initial, mask = false, onApply, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const photo = useRef<HTMLImageElement>(null)
  const layer = useRef<HTMLCanvasElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const seed = useRef<HTMLImageElement | null>(null)
  const history = useRef<Step[]>([])
  const redoStack = useRef<Step[]>([])
  const pen = useRef<{ id: number; x: number; y: number; stroke: Stroke } | null>(null)
  const [color, setColor] = useState(accent)
  const [tool, setTool] = useState<Tool>('pen')
  const [text, setText] = useState('')
  const [size, setSize] = useState(mask ? 32 : 4)
  const [opacity, setOpacity] = useState(55)
  const [feather, setFeather] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [hasInk, setHasInk] = useState(false)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const title = mask ? tr('遮罩') : tr('标注')
  const maxBytes = mask ? 4_000_000 : 50_000_000

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])

  useEffect(() => {
    const img = photo.current!
    const canvas = layer.current!
    const baseURL = URL.createObjectURL(image)
    const inkURL = initial && URL.createObjectURL(initial)
    let active = true
    setReady(false)
    setError('')
    setSaving(false)
    setCanUndo(false)
    setCanRedo(false)
    setHasInk(false)
    history.current = []
    redoStack.current = []
    seed.current = pen.current = null

    async function load() {
      img.src = baseURL
      await img.decode()
      if (!active) return
      const { naturalWidth: w, naturalHeight: h } = img
      if (w * h > 16_777_216) {
        setError(tr('首图超过 16,777,216 像素。请先在参考图管理中缩小图片。'))
        return
      }
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error()
      ctx.fillRect(0, 0, 1, 1)
      if (!ctx.getImageData(0, 0, 1, 1).data[3]) throw new Error()
      ctx.clearRect(0, 0, w, h)
      if (inkURL) {
        const overlay = new Image()
        overlay.src = inkURL
        await overlay.decode()
        if (!active) return
        if (overlay.naturalWidth !== w || overlay.naturalHeight !== h) {
          setError(tr('已有图层与首图尺寸不一致，请重新选择参考图。'))
          return
        }
        seed.current = overlay
        paint(ctx, { image: overlay }, mask)
        setHasInk(true)
      }
      setReady(true)
    }
    load().catch(() => {
      if (active) setError(tr('无法载入图片或创建画布，请缩小图片或换一张参考图。'))
    })
    return () => {
      active = false
      URL.revokeObjectURL(baseURL)
      if (inkURL) URL.revokeObjectURL(inkURL)
      canvas.width = canvas.height = 0
    }
  }, [image, initial, mask])

  function redraw() {
    const canvas = layer.current!
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const steps = history.current
    const clearIndex = steps.lastIndexOf('clear')
    if (seed.current && clearIndex === -1) paint(ctx, { image: seed.current }, mask)
    for (const step of steps.slice(clearIndex + 1)) paint(ctx, step, mask)
    setCanUndo(steps.length > 0)
    setCanRedo(!!redoStack.current.length)
    setHasInk(steps.length ? steps.at(-1) !== 'clear' : !!seed.current)
    setError('')
  }
  function record(step: Step) {
    if (pen.current) return
    redoStack.current = []
    history.current.push(step)
    redraw()
  }
  function undo(redo = false) {
    if (!ready || saving || pen.current) return
    const step = (redo ? redoStack : history).current.pop()
    if (step) (redo ? history : redoStack).current.push(step)
    redraw()
  }

  function begin(event: PointerEvent<HTMLCanvasElement>) {
    if (!ready || saving || pen.current || event.button !== 0) return
    if (tool === 'text' && !text.trim()) return setError(tr('请先输入标注文字，再点选图片。'))
    const canvas = event.currentTarget
    canvas.setPointerCapture(event.pointerId)
    const { x, y, scale } = point(event)
    const stroke = { tool, color, text, x, y, width: Math.max(1, size * scale), path: new Path2D() }
    if (tool === 'move') {
      pen.current = {
        id: event.pointerId,
        x: event.clientX - offset.x,
        y: event.clientY - offset.y,
        stroke,
      }
      return
    }
    stroke.path.moveTo(x, y)
    stroke.path.lineTo(x + 0.001, y)
    pen.current = { id: event.pointerId, x, y, stroke }
    history.current.push(stroke)
    redoStack.current = []
    paint(canvas.getContext('2d')!, stroke, mask)
    setError('')
    setCanUndo(true)
    setCanRedo(false)
    setHasInk(true)
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const active = pen.current
    if (!active || active.id !== event.pointerId) return
    const { stroke } = active
    if (stroke.tool === 'text') return
    if (stroke.tool === 'move') {
      const rect = event.currentTarget.getBoundingClientRect()
      const cap = (v: number, n: number) => Math.max(-n / 2, Math.min(n / 2, v))
      setOffset({
        x: cap(event.clientX - active.x, rect.width),
        y: cap(event.clientY - active.y, rect.height),
      })
      return
    }
    const { x, y } = point(event)
    const path = new Path2D()
    if (stroke.tool === 'pen' || stroke.tool === 'erase') {
      path.moveTo(active.x, active.y)
      path.lineTo(x, y)
      paint(event.currentTarget.getContext('2d')!, { ...stroke, path }, mask)
      stroke.path.lineTo(x, y)
      active.x = x
      active.y = y
      return
    }
    const dx = x - stroke.x,
      dy = y - stroke.y
    if (stroke.tool === 'rect') path.rect(stroke.x, stroke.y, dx, dy)
    else if (stroke.tool === 'oval')
      path.ellipse(x - dx / 2, y - dy / 2, Math.abs(dx / 2), Math.abs(dy / 2), 0, 0, 2 * Math.PI)
    else {
      const angle = Math.atan2(dy, dx)
      const head = Math.min(5 * stroke.width, Math.hypot(dx, dy) / 2)
      path.moveTo(stroke.x, stroke.y)
      path.lineTo(x, y)
      for (const direction of [-0.52, 0.52]) {
        path.moveTo(x, y)
        path.lineTo(x - Math.cos(angle + direction) * head, y - Math.sin(angle + direction) * head)
      }
    }
    stroke.path = path
    redraw()
  }

  function end(event: PointerEvent<HTMLCanvasElement>) {
    if (event.pointerId === pen.current?.id) pen.current = null
  }

  async function upload(file: File) {
    if (file.type !== 'image/png' || file.size >= maxBytes)
      return setError(tr('请导入小于 ') + maxBytes / 1e6 + tr(' MB 的 PNG。'))
    const url = URL.createObjectURL(file)
    setSaving(true)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      const canvas = layer.current
      if (!canvas) return
      if (img.naturalWidth !== canvas.width || img.naturalHeight !== canvas.height)
        return setError(tr('请使用与首图同尺寸的 PNG 图层。'))
      record({ image: img })
    } catch {
      setError(tr('无法读取此图片。'))
    } finally {
      URL.revokeObjectURL(url)
      setSaving(false)
    }
  }

  async function apply(download = false) {
    const canvas = layer.current!
    if (pen.current || saving || !ready) return
    if (!hasInk) return onApply()
    setSaving(true)
    try {
      const range = alphaRange(canvas.getContext('2d')!)
      if (range.max === 0) {
        if (initial && !download) return onApply()
        return setError(tr('请先画出需要编辑的位置。'))
      }
      if (!mask && range.min !== 0) return setError(tr('请留出部分透明区域，用线条圈出要修改的位置即可。'))
      let output = canvas
      if (mask) {
        output = document.createElement('canvas')
        output.width = canvas.width
        output.height = canvas.height
        const ctx = output.getContext('2d', { willReadFrequently: true })!
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.globalCompositeOperation = 'destination-out'
        ctx.drawImage(canvas, 0, 0)
        if (feather) {
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
          featherAlpha(pixels, feather)
          ctx.putImageData(pixels, 0, 0)
        }
        if (alphaRange(ctx).min !== 0)
          return setError(tr('遮罩至少需要一处完全透明的选区。请扩大选区或减小羽化。'))
      }
      const blob = await png(output)
      if (canvas !== layer.current) return
      if (blob.size >= maxBytes) return setError(tr('图层过大。请简化笔迹或缩小首图。'))
      const file = new File([blob], mask ? 'mask.png' : 'markup.png', { type: 'image/png' })
      if (download) {
        const a = document.createElement('a')
        a.download = file.name
        a.href = URL.createObjectURL(file)
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 30000)
      } else onApply(file)
    } catch {
      setError(tr('无法导出图层，请缩小图片后重试。'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="markup"
      aria-labelledby="markup-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.target instanceof HTMLInputElement) return
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
          event.preventDefault()
          undo(event.shiftKey)
        }
      }}
    >
      <header className="markup-head">
        <h2 id="markup-title">
          <Brush size={19} />
          {mask ? tr('局部重绘') : tr('标注参考图')}
        </h2>
        <button type="button" aria-label={tr('关闭{0}', title)} onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      <p className="markup-tip">
        {mask
          ? tr('涂抹要修改的区域。红色选区将导出为全透明像素，羽化在导出时生效。')
          : tr('圈出要修改的位置，再用提示词说明改动和需要保留的细节。')}
      </p>
      <div className="markup-stage">
        {!ready && !error && <span role="status">{tr('正在载入图片…')}</span>}
        <div
          className="markup-sheet"
          hidden={!ready}
          style={{ transform: 'translate(' + offset.x + 'px,' + offset.y + 'px) scale(' + zoom + ')' }}
        >
          <img ref={photo} alt={tr('首张参考图')} draggable={false} />
          <canvas
            ref={layer}
            style={{ opacity: mask ? opacity / 100 : 1, cursor: tool === 'move' ? 'grab' : 'crosshair' }}
            aria-label={tr('在参考图上绘制{0}', title)}
            onPointerDown={begin}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onLostPointerCapture={end}
          />
        </div>
        {!ready && error && <span role="alert">{error}</span>}
      </div>
      {ready && (
        <>
          <fieldset disabled={saving} className="markup-controls">
            <div className="markup-toolbar">
              {tools
                .filter(([id]) => !mask || !['arrow', 'text'].includes(id))
                .map(([id, label, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    title={tr(label)}
                    aria-label={tr(label)}
                    aria-pressed={tool === id}
                    onClick={() => setTool(id)}
                  >
                    <Icon />
                  </button>
                ))}
              <span className="markup-gap" />
              <button
                type="button"
                title={tr('缩小')}
                aria-label={tr('缩小画布')}
                disabled={zoom <= 0.25}
                onClick={() => setZoom(Math.max(0.25, zoom / 1.5))}
              >
                <ZoomOut />
              </button>
              <button
                type="button"
                title={tr('放大')}
                aria-label={tr('放大画布')}
                disabled={zoom >= 32}
                onClick={() => setZoom(Math.min(32, zoom * 1.5))}
              >
                <ZoomIn />
              </button>
              <button
                type="button"
                title={tr('适应窗口')}
                onClick={() => {
                  setZoom(1)
                  setOffset({ x: 0, y: 0 })
                }}
              >
                {tr('适应')}
              </button>
              <button
                type="button"
                title={tr('原始尺寸')}
                onClick={() => {
                  setZoom(layer.current!.width / layer.current!.clientWidth)
                  setOffset({ x: 0, y: 0 })
                }}
              >
                1:1
              </button>
            </div>
            {tool === 'text' && (
              <input
                type="text"
                value={text}
                placeholder={tr('输入内容后点选位置')}
                maxLength={80}
                onChange={(e) => setText(e.target.value)}
              />
            )}
            <div className="markup-tools">
              {!mask && (
                <div className="markup-palette" role="group" aria-label={tr('画笔颜色')}>
                  {inks.map(([label, value]) => (
                    <button
                      key={label}
                      type="button"
                      aria-label={tr(label)}
                      aria-pressed={color === value}
                      onClick={() => setColor(value)}
                    >
                      <span style={{ backgroundColor: value }} />
                    </button>
                  ))}
                </div>
              )}
              <label>
                {tr('粗细')}
                <input
                  type="range"
                  aria-label={tr('画笔粗细')}
                  min="1"
                  max={mask ? 128 : 48}
                  value={size}
                  onChange={(e) => setSize(+e.target.value)}
                />
              </label>
              {mask && (
                <>
                  <label>
                    {tr('显色')}
                    <input
                      type="range"
                      aria-label={tr('遮罩透明度')}
                      min="10"
                      max="95"
                      value={opacity}
                      onChange={(e) => setOpacity(+e.target.value)}
                    />
                  </label>
                  <label>
                    {tr('羽化 ')}
                    {feather}px
                    <input
                      type="range"
                      aria-label={tr('羽化')}
                      min="0"
                      max="32"
                      value={feather}
                      onChange={(e) => setFeather(+e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>
            <div className="markup-toolbar">
              <input
                hidden
                ref={picker}
                type="file"
                accept="image/png"
                aria-label={tr('导入{0} PNG', title)}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void upload(file)
                  e.target.value = ''
                }}
              />
              <button type="button" onClick={() => picker.current?.click()}>
                <Upload />
                {tr('导入')}
              </button>
              <button type="button" disabled={!hasInk} onClick={() => void apply(true)}>
                <Download />
                {tr('导出')}
              </button>
              <span className="markup-gap" />
              {mask && (
                <>
                  <button type="button" onClick={() => record('all')}>
                    {tr('全选')}
                  </button>
                  <button type="button" onClick={() => record('invert')}>
                    {tr('反选')}
                  </button>
                </>
              )}
              <button
                type="button"
                title={tr('撤销 (⌘/Ctrl + Z)')}
                disabled={!canUndo}
                onClick={() => undo()}
              >
                <Undo2 />
                {tr('撤销')}
              </button>
              <button
                type="button"
                title={tr('重做 (⌘/Ctrl + Shift + Z)')}
                disabled={!canRedo}
                onClick={() => undo(true)}
              >
                <Redo2 />
                {tr('重做')}
              </button>
              <button type="button" disabled={!hasInk} onClick={() => record('clear')}>
                {tr('清空')}
              </button>
            </div>
          </fieldset>
        </>
      )}
      {ready && error && (
        <p className="markup-error" role="alert">
          {error}
        </p>
      )}
      <footer className="markup-actions">
        <button type="button" onClick={onClose}>
          {tr('取消')}
        </button>
        <button
          type="button"
          className="markup-apply"
          disabled={!ready || saving || (!initial && !hasInk)}
          onClick={() => void apply()}
        >
          <Check size={16} />
          {saving ? tr('正在保存…') : tr(initial && !hasInk ? '移除{0}' : '应用{0}', title)}
        </button>
      </footer>
    </dialog>
  )
}
