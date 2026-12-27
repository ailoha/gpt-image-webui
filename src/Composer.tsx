import { useState, useRef, useEffect } from 'react'
import {
  SlidersHorizontal,
  ChevronDown,
  Dices,
  RotateCcw,
  ImagePlus,
  X,
  PenLine,
  Sparkles,
  Ellipsis,
  LoaderCircle,
  Settings2,
  Zap,
  Layers,
  Aperture,
  Scan,
  ArrowLeftRight,
  Info,
} from 'lucide-react'
import { type Settings, estimate, validate } from './api'
import { defaults, dollars, isRaster } from './studio'
import { Modal, Select, Picture } from './ui'
import { grants } from './Keys'
import Markup from './Markup'

const sizes = [
  ['1024x1024', '1:1', 17, 17],
  ['1536x1024', '3:2', 22, 15],
  ['1024x1536', '2:3', 15, 22],
  ['1536x864', '16:9', 24, 14],
  ['864x1536', '9:16', 14, 24],
] as const
const qualities: [Settings['quality'], string][] = [
  ['auto', '自动'],
  ['low', '低'],
  ['medium', '中'],
  ['high', '高'],
  ['xhigh', '超高'],
  ['max', '最高'],
]
const nums = (n: number, start = 1, suffix = ''): [number, string][] =>
  Array.from({ length: n }, (_, i) => [start + i, start + i + suffix])

export type Draft = { settings: Settings; prompt: string; images: File[]; markup?: File }
type Props = {
  draft: Draft
  change: (d: Partial<Draft>) => void
  inspiration: () => void
  notify: (s: string) => void
  busy: boolean
  run: () => void
  stop: () => void
  active: boolean
}
export function Composer({ draft, change, inspiration, notify, busy, run, stop, active }: Props) {
  const { settings: s, prompt, images, markup } = draft
  const [more, setMore] = useState(!sizes.some(([size]) => size === s.size))
  const [help, setHelp] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [drag, setDrag] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const advancedRef = useRef<HTMLDivElement>(null)
  const set = (patch: Partial<Settings>) => change({ settings: { ...s, ...patch } })
  const cost = estimate(s)
  const { output_format: format } = s
  const gif = format === 'gif',
    svg = format === 'svg'
  const error = validate(s, 'x', [])
  const [w, h] = s.size === 'auto' ? ['', ''] : s.size.split('x')
  function add(files: File[]) {
    if (!files.length || busy) return
    if (files.some((f) => !isRaster(f) || !f.size || f.size >= 50_000_000))
      return notify('请添加小于 50 MB 的 PNG、JPEG 或 WebP 图片')
    if (files.length + images.length > 16) return notify('最多可添加 16 张参考图')
    change({ images: [...images, ...files] })
  }
  useEffect(() => {
    if (!active) return
    const paste = (e: ClipboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if (e.clipboardData?.files.length) {
        e.preventDefault()
        add([...e.clipboardData.files])
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })
  useEffect(() => {
    if (!sizes.some(([value]) => value === s.size)) setMore(true)
  }, [s.size])
  const isCustom = !sizes.some(([size]) => s.size === size)
  const swapSize = (size: string) => {
    set({ size })
    setMore(!sizes.some(([v]) => v === size))
  }
  function setFormat(output_format: Settings['output_format']) {
    const adjusted: Partial<Settings> = { output_format }
    if (output_format === 'svg') adjusted.n = 1
    if (['jpeg', 'gif'].includes(output_format) && s.background === 'transparent')
      adjusted.background = 'auto'
    if (output_format === 'gif' || gif) adjusted.size = output_format === 'gif' ? 'auto' : defaults.size
    set(adjusted)
  }
  return (
    <section className="card composer" aria-label="创作设置">
      <div className="row between sectionhead">
        <h2>
          <SlidersHorizontal />
          创作设置
        </h2>
        <button
          className="link muted"
          disabled={busy}
          onClick={() => {
            change({ settings: { ...defaults } })
            setMore(false)
            setAdvanced(false)
            notify('参数已重置，提示词和参考图已保留')
          }}
        >
          <RotateCcw />
          重置
        </button>
      </div>
      <fieldset className="fields" disabled={busy}>
        <div className="group">
          <div className="row between">
            <label htmlFor="prompt">提示词</label>
            <button className="link" onClick={inspiration}>
              <Dices />
              随机灵感
            </button>
          </div>
          <div
            className={'promptBox' + (drag ? ' drag' : '')}
            onDragOver={(e) => {
              e.preventDefault()
              setDrag(true)
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDrag(false)
              add([...e.dataTransfer.files])
            }}
          >
            <textarea
              id="prompt"
              value={prompt}
              placeholder="描述画面中的主体、场景、光线和风格…"
              maxLength={32000}
              onChange={(e) => change({ prompt: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  run()
                }
              }}
            />
            {images.length > 0 && (
              <div className="refs">
                {images.map((f, i) => (
                  <div key={i}>
                    <Picture src={f} alt={'参考图 ' + (i + 1)} />
                    {!i && markup && <Picture src={markup} className="overlay" />}
                    <button
                      aria-label={'移除参考图 ' + (i + 1)}
                      type="button"
                      onClick={() =>
                        change({ images: images.filter((_, j) => j !== i), markup: i ? markup : undefined })
                      }
                    >
                      <X />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="promptFoot row between">
              <input
                type="file"
                multiple
                hidden
                accept="image/jpeg,image/png,image/webp"
                ref={picker}
                onChange={(e) => {
                  add([...(e.target.files || [])])
                  e.target.value = ''
                }}
              />
              <div className="row">
                <button
                  type="button"
                  className="addRef"
                  title="选择、拖放或粘贴图片，最多 16 张，每张小于 50 MB"
                  onClick={() => picker.current?.click()}
                >
                  <ImagePlus />
                  参考图{images.length > 0 ? ' ' + images.length : ''}
                </button>
                {!!images.length && (
                  <button type="button" className="link" onClick={() => setDrawing(true)}>
                    <PenLine />
                    {markup ? '修改标注' : '标注首图'}
                  </button>
                )}
              </div>
              <small>{prompt.length} / 32000</small>
            </div>
          </div>
          {markup && <span className="muted">请在提示词中说明标记区域的改动，并要求去掉笔迹。</span>}
        </div>
        <div className="modelField">
          <button
            type="button"
            className="helpButton"
            onClick={() => setHelp(true)}
            aria-label="模型与费用说明"
            title="模型与费用说明"
          >
            <Info />
          </button>
          <Select<Settings['model']>
            label="模型"
            value={s.model}
            icon={<Aperture className="modelIcon" />}
            options={[
              ['gpt-image-2.6-flare', 'GPT Image 2.6 Flare'],
              ['gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst'],
            ]}
            change={(model) => set({ model })}
          />
        </div>
        <div className="group">
          <div className="row between">
            <span>画面比例</span>
            <small>
              {s.size === 'auto' ? '自动尺寸' : s.size.replace('x', ' × ') + (gif ? ' / 帧' : '')}
            </small>
          </div>
          <div className="ratios">
            {sizes.map(([size, label, width, height]) => (
              <button
                key={label}
                title={size.replace('x', ' × ')}
                aria-pressed={s.size === size}
                onClick={() => swapSize(size)}
              >
                <span>
                  <i style={{ width, height }} />
                </span>
                {label}
              </button>
            ))}
            <button aria-expanded={more} aria-pressed={isCustom} onClick={() => setMore(!more)}>
              <span>
                <Ellipsis />
              </span>
              {s.size === 'auto' ? '自动' : isCustom ? '自定' : '更多'}
            </button>
          </div>
          {more && (
            <div className="extraSize">
              <div className="row wrap">
                {[
                  ['auto', '自动'],
                  ['1152x864', '4:3'],
                  ['864x1152', '3:4'],
                  ['1280x1024', '5:4'],
                  ['1024x1280', '4:5'],
                  ...(gif ? [['512x512', '512²']] : [['3840x2160', '4K']]),
                ].map(([v, t]) => (
                  <button key={v} aria-pressed={v === s.size} onClick={() => set({ size: v })}>
                    {t}
                  </button>
                ))}
              </div>
              <div className="row dims">
                <Scan />
                <input
                  type="number"
                  aria-label="自定义宽度"
                  min={16}
                  max={3840}
                  step={16}
                  value={w}
                  placeholder="宽"
                  onChange={(e) => set({ size: e.target.value + 'x' + h })}
                />
                <button title="交换宽高" aria-label="交换宽高" onClick={() => set({ size: h + 'x' + w })}>
                  <ArrowLeftRight />
                </button>
                <input
                  type="number"
                  aria-label="自定义高度"
                  min={16}
                  max={3840}
                  step={16}
                  value={h}
                  placeholder="高"
                  onChange={(e) => set({ size: w + 'x' + e.target.value })}
                />
                px
              </div>
            </div>
          )}
          {error && <div className="bad">{error}</div>}
        </div>
        <div className="pair">
          <Select
            label="画质"
            value={s.quality}
            options={qualities}
            change={(quality) => set({ quality })}
            icon={<Zap />}
          />
          <Select
            label="生成数量"
            value={s.n}
            options={nums(10, 1, ' 张')}
            change={(n) => set({ n })}
            disabled={svg}
            icon={<Layers />}
          />
        </div>
        <div className="advanced" ref={advancedRef}>
          <button
            className="row between expand"
            aria-expanded={advanced}
            onClick={() => {
              setAdvanced(!advanced)
              if (!advanced)
                requestAnimationFrame(() =>
                  advancedRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
                )
            }}
          >
            <span className="row">
              <Settings2 />
              高级设置
            </span>
            <span className="row">
              <small>{format.toUpperCase()}</small>
              <ChevronDown />
            </span>
          </button>
          {advanced && (
            <div className="extras stack">
              <div className="pair">
                <Select<Settings['output_format']>
                  label="格式"
                  value={format}
                  change={setFormat}
                  options={[
                    ['png', 'PNG'],
                    ['jpeg', 'JPEG'],
                    ['webp', 'WebP'],
                    ['svg', 'SVG'],
                    ['gif', 'GIF'],
                  ]}
                />
                <Select<Settings['background']>
                  label="背景"
                  value={s.background}
                  change={(background) => set({ background })}
                  options={
                    gif || format === 'jpeg'
                      ? [
                          ['auto', '自动'],
                          ['opaque', '不透明'],
                        ]
                      : [
                          ['auto', '自动'],
                          ['opaque', '不透明'],
                          ['transparent', '透明'],
                        ]
                  }
                />
              </div>
              {(format === 'webp' || format === 'jpeg') && (
                <label>
                  压缩参数 {s.output_compression}%
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={s.output_compression}
                    onChange={(e) => set({ output_compression: +e.target.value })}
                  />
                </label>
              )}
              <div className="pair">
                <Select<Settings['complexity']>
                  label="构图复杂度"
                  value={s.complexity}
                  options={[
                    ['low', '低'],
                    ['medium', '中'],
                    ['high', '高'],
                  ]}
                  change={(complexity) => set({ complexity })}
                />
                <Select
                  label="流式预览"
                  value={gif || svg || s.n > 1 ? 0 : s.partial_images}
                  disabled={gif || svg || s.n > 1}
                  options={[[0, '关闭'], ...nums(3, 1, ' 张')]}
                  change={(partial_images) => set({ partial_images })}
                />
              </div>
              {svg && (
                <label className="inputLabel">
                  SVG 编写模型（可选）
                  <input
                    autoComplete="off"
                    placeholder="仅已开通模型选择的项目填写 ID"
                    maxLength={100}
                    value={s.svg_model || ''}
                    onChange={(e) => {
                      const id = e.target.value.trim()
                      if (!id || /^(?!sk-)[a-zA-Z0-9._:-]{1,100}$/.test(id)) set({ svg_model: id })
                    }}
                  />
                </label>
              )}
              {gif && (
                <div className="pair">
                  <Select
                    label="帧数"
                    value={s.frame_count}
                    options={nums(15, 2)}
                    change={(frame_count) => set({ frame_count })}
                  />
                  <label className="inputLabel">
                    每帧毫秒数
                    <input
                      type="number"
                      min={20}
                      max={2000}
                      step={10}
                      value={s.frame_duration_ms || ''}
                      onChange={(e) => set({ frame_duration_ms: +e.target.value })}
                    />
                  </label>
                </div>
              )}
              <p className="muted">
                {gif
                  ? 'GIF 需要项目权限。建议自动尺寸，在提示词中描述运动和循环方式。'
                  : svg
                    ? 'SVG 需要项目权限，每次限一张，矢量化另计费。'
                    : '单张静态图可开启流式预览，每张预览约 $0.003。'}
              </p>
            </div>
          )}
        </div>
      </fieldset>
      {busy ? (
        <button className="secondary generate" onClick={stop}>
          <LoaderCircle className="spin" />
          停止等待
        </button>
      ) : (
        <button className="primary generate" disabled={!!error} onClick={run}>
          <Sparkles />
          {images.length ? '编辑图像' : '生成图像'}
          <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} ↵</kbd>
        </button>
      )}
      <div className="price">
        {busy ? (
          '停止等待后，已提交的任务仍可能计费。'
        ) : (
          <>
            <button
              onClick={() => setHelp(true)}
              title="根据设置估算本次输出，含所选预览，不含提示词或参考图。最终以 OpenAI 账单为准。"
            >
              {cost === null ? '费用按实际用量结算' : '预计输出费 ' + dollars(cost)} <Info />
            </button>
            <a href={grants} target="_blank" rel="noreferrer">
              查看额度
            </a>
          </>
        )}
      </div>
      {help && (
        <Modal title="模型与费用说明" onClose={() => setHelp(false)}>
          <div className="stack help">
            <p>
              <b>Flare</b> 适合快速试构图和配色。先用低画质生成一张，确定方向后再提高画质。
            </p>
            <p>
              <b>Sunburst</b> 适合精细编辑、文字排版与复杂画面。点「参考图」添加图片即可切换到编辑模式。
            </p>
            <p>
              <b>画质</b> 控制细节。高级设置里的<b>构图复杂度</b>
              控制规划程度。只改一处时可以调低，复杂布局建议选高。
            </p>
            <div className="infobox">
              <Info />
              <p>
                两款模型的标准单价相同。输出费用按画质、尺寸、张数和预览估算。提示词和参考图输入另计，自动参数、SVG
                和 GIF 请以实际账单为准。
              </p>
            </div>
            <div className="row between">
              <a
                href="https://developers.openai.com/api/docs/guides/image-generation#calculating-costs"
                target="_blank"
                rel="noreferrer"
              >
                官方费用估算器
              </a>
              <a href="https://platform.openai.com/usage" target="_blank" rel="noreferrer">
                查看实际用量
              </a>
            </div>
          </div>
        </Modal>
      )}
      {drawing && (
        <Markup
          image={images[0]}
          initial={markup}
          onClose={() => setDrawing(false)}
          onApply={(file) => {
            change({ markup: file })
            setDrawing(false)
          }}
        />
      )}
    </section>
  )
}
