import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Brush, Check, Eraser, Undo2, X } from 'lucide-react'
import './markup.css'

type Props = {
  image: File
  initial?: File
  onApply: (overlay?: File) => void
  onClose: () => void
}

type Stroke = {
  color: string
  width: number
  path: Path2D
}

const inks = [
  ['红色', '#ff364c'],
  ['黄色', '#ffd42a'],
  ['绿色', '#06c994'],
  ['蓝色', '#367aff'],
]

function paint(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.lineWidth = stroke.width
  ctx.strokeStyle = stroke.color
  ctx.stroke(stroke.path)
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

function hasTransparentPixel(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas
  // Read small strips so even a 16 MP drawing needs no second full canvas.
  for (let y = 0; y < height; y += 16) {
    const { data } = ctx.getImageData(0, y, width, Math.min(16, height - y))
    for (let i = 3; i < data.length; i += 4) if (data[i] === 0) return true
  }
  return false
}

export default function Markup({ image, initial, onApply, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const photo = useRef<HTMLImageElement>(null)
  const layer = useRef<HTMLCanvasElement>(null)
  const seed = useRef<HTMLImageElement | null>(null)
  const history = useRef<(Stroke | 'clear')[]>([])
  const pen = useRef<{ id: number; x: number; y: number; stroke: Stroke } | null>(null)
  const [color, setColor] = useState(inks[0][1])
  const [size, setSize] = useState(4)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [hasInk, setHasInk] = useState(false)
  const [canUndo, setCanUndo] = useState(false)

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
    setHasInk(false)
    history.current = []
    seed.current = pen.current = null

    async function load() {
      img.src = baseURL
      await img.decode()
      if (!active) return
      // The browser exposes the oriented intrinsic dimensions for EXIF photos.
      const { naturalWidth: w, naturalHeight: h } = img
      if (w * h > 16_777_216) {
        setError('首张参考图超过 16,777,216 像素。请先缩小图片再标注。')
        return
      }
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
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
          setError('已有标注与首图尺寸不一致，请重新选择参考图。')
          return
        }
        seed.current = overlay
        ctx.drawImage(overlay, 0, 0)
        setHasInk(true)
      }
      setReady(true)
    }
    load().catch(() => {
      if (active) setError('无法载入图片或创建画布，请缩小图片或换一张参考图。')
    })
    return () => {
      active = false
      URL.revokeObjectURL(baseURL)
      if (inkURL) URL.revokeObjectURL(inkURL)
      canvas.width = canvas.height = 0
    }
  }, [image, initial])

  function redraw() {
    const canvas = layer.current!
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const steps = history.current
    const clearIndex = steps.lastIndexOf('clear')
    if (seed.current && clearIndex === -1) ctx.drawImage(seed.current, 0, 0)
    for (const step of steps.slice(clearIndex + 1)) if (step !== 'clear') paint(ctx, step)
    setCanUndo(steps.length > 0)
    setHasInk(steps.length ? steps.at(-1) !== 'clear' : !!seed.current)
    setError('')
  }

  function undo() {
    if (!ready || saving || pen.current || !history.current.length) return
    history.current.pop()
    redraw()
  }

  function begin(event: PointerEvent<HTMLCanvasElement>) {
    if (!ready || saving || pen.current || event.button !== 0) return
    const canvas = event.currentTarget
    canvas.setPointerCapture(event.pointerId)
    const { x, y, scale } = point(event)
    const stroke = { color, width: Math.max(1, size * scale), path: new Path2D() }
    stroke.path.moveTo(x, y)
    stroke.path.lineTo(x + 0.001, y)
    pen.current = { id: event.pointerId, x, y, stroke }
    history.current.push(stroke)
    paint(canvas.getContext('2d')!, stroke)
    setError('')
    setCanUndo(true)
    setHasInk(true)
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const active = pen.current
    if (!active || active.id !== event.pointerId) return
    const { x, y } = point(event)
    const path = new Path2D()
    path.moveTo(active.x, active.y)
    path.lineTo(x, y)
    paint(event.currentTarget.getContext('2d')!, { ...active.stroke, path })
    active.stroke.path.lineTo(x, y)
    active.x = x
    active.y = y
  }

  function end(event: PointerEvent<HTMLCanvasElement>) {
    if (event.pointerId === pen.current?.id) pen.current = null
  }

  function apply() {
    const canvas = layer.current!
    if (pen.current || saving || !ready) return
    if (!hasInk) return onApply()
    setSaving(true)
    const fail = () => {
      setSaving(false)
      setError('无法导出标注，请减少笔迹或缩小图片后重试。')
    }
    try {
      if (!hasTransparentPixel(canvas.getContext('2d')!)) {
        setSaving(false)
        setError('请留出部分透明区域，用线条圈出要修改的位置即可。')
        return
      }
      canvas.toBlob((blob) => {
        if (canvas !== layer.current) return
        if (!blob || blob.size > 50_000_000) return fail()
        setSaving(false)
        onApply(new File([blob], 'markup.png', { type: 'image/png' }))
      }, 'image/png')
    } catch {
      fail()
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
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
          event.preventDefault()
          undo()
        }
      }}
    >
      <header className="markup-head">
        <h2 id="markup-title">
          <Brush size={19} />
          标注参考图
        </h2>
        <button type="button" aria-label="关闭标注" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      <p className="markup-tip">在首图上圈出要修改的位置，再用提示词说明改动和需要保留的细节。</p>
      <div className="markup-stage">
        {!ready && !error && <span role="status">正在载入图片…</span>}
        <div className="markup-sheet" hidden={!ready}>
          <img ref={photo} alt="首张参考图" draggable={false} />
          <canvas
            ref={layer}
            aria-label="在参考图上绘制标注"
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
        <div className="markup-tools">
          <div className="markup-palette" role="group" aria-label="画笔颜色">
            {inks.map(([label, value]) => (
              <button
                key={label}
                type="button"
                aria-label={label}
                aria-pressed={color === value}
                onClick={() => setColor(value)}
              >
                <span style={{ backgroundColor: value }} />
              </button>
            ))}
          </div>
          <label>
            粗细
            <input
              type="range"
              aria-label="画笔粗细"
              min="1"
              max="16"
              value={size}
              onChange={(event) => setSize(event.target.valueAsNumber)}
            />
          </label>
          <div className="markup-history">
            <button type="button" title="撤销 (⌘/Ctrl + Z)" disabled={!canUndo || saving} onClick={undo}>
              <Undo2 size={16} />
              撤销
            </button>
            <button
              type="button"
              disabled={!hasInk || saving}
              onClick={() => {
                if (!pen.current) {
                  history.current.push('clear')
                  redraw()
                }
              }}
            >
              <Eraser size={16} />
              清空
            </button>
          </div>
        </div>
      )}
      {ready && error && (
        <p className="markup-error" role="alert">
          {error}
        </p>
      )}
      <footer className="markup-actions">
        <button type="button" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="markup-apply"
          disabled={!ready || saving || (!initial && !hasInk)}
          onClick={apply}
        >
          <Check size={16} />
          {saving ? '正在保存…' : initial && !hasInk ? '移除标注' : '应用标注'}
        </button>
      </footer>
    </dialog>
  )
}
