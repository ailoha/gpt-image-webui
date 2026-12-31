import { tr } from './i18n.ts'
import { useState } from 'react'
import { ArrowLeftRight, ChevronDown, Ellipsis, Info, Scan } from 'lucide-react'
import { Modal } from './ui'
import { prefs } from './studio'
import { projectName } from './storage'
import {
  labels,
  fitSize,
  scenes,
  aspectLabels,
  sizeError,
  maxPixels,
  landscape4K,
  largestSize,
  levels,
  maxEdge,
  portrait4K,
  pretty,
  ratioOf,
  ratios,
  step,
  type Ratio,
} from './resolution'

const shapes = [
  [17, 17],
  [22, 15],
  [15, 22],
  [24, 14],
  [14, 24],
]

type Props = {
  size: string
  format: string
  onSize: (size: string) => void
  pro?: boolean
  reference?: string
}

const pinKey = projectName + ':sizes'
function readPins(): string[] {
  try {
    const stored: unknown = JSON.parse(prefs.get(pinKey) || '[]')
    if (Array.isArray(stored))
      return [...new Set(stored.filter((s) => s !== 'auto' && !sizeError(s, false)))].slice(0, 12)
  } catch {
    /* A damaged preset list should not prevent creating images. */
  }
  return []
}

export default function Resolution({ size, format, onSize, pro, reference }: Props) {
  const gif = format === 'gif',
    svg = format === 'svg'
  const [pins, setPins] = useState(readPins)
  const [lock, setLock] = useState<number>()
  const [more, setMore] = useState(false)
  const [info, setInfo] = useState(false)
  // Retain the width and height fields while typing, even when an intermediate
  // value matches a preset. Only the API's size string needs to be persisted.
  const [manualSize, setManualSize] = useState<string>()
  const auto = size === 'auto'
  const aspect = ratioOf(size)
  const [w, h] = size.split('x').map(Number)
  const [rw, rh] = (reference || '').split('x').map(Number)
  const validPair = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0
  const ratio = ratios.find((r) => r.name === aspect)
  const level = levels.find((l) => ratio?.[l] === size)
  const maximum = gif ? '' : largestSize(size)
  const manual = !auto && (manualSize === size || !(gif ? ratio?.gif === size : level))
  const [width, height] = auto ? ['', ''] : size.split('x')
  const extra = ratio && ratios.indexOf(ratio) >= shapes.length
  const current = ratio || ratios[0]
  const options: [string, string][] =
    manual && !ratio
      ? maximum
        ? [[maximum, tr('最高 · ') + pretty(maximum)]]
        : []
      : gif
        ? [[current.gif, pretty(current.gif) + tr(' / 帧')]]
        : levels.map((l) => [current[l], tr(labels[l]) + ' · ' + pretty(current[l])])
  function choose(value: string) {
    setLock(undefined)
    setManualSize(undefined)
    setMore(false)
    onSize(value)
  }
  function input(value: string) {
    setManualSize(value)
    onSize(value)
  }
  function sizeFor(r: Ratio) {
    return gif ? r.gif : r[level || 'standard']
  }
  const pinned = pins.includes(size)
  const aspectName = aspectLabels[aspect] || aspect
  function togglePin() {
    const next = pinned ? pins.filter((x) => x !== size) : [size, ...pins].slice(0, 12)
    setPins(next)
    prefs.set(pinKey, JSON.stringify(next))
  }
  function typeEdge(edge: string, horizontal: boolean) {
    if (!lock || !+edge) return input(horizontal ? edge + 'x' + height : width + 'x' + edge)
    const short = Math.max(step, Math.round((horizontal ? +edge / lock : +edge * lock) / step) * step)
    input(horizontal ? edge + 'x' + short : short + 'x' + edge)
  }
  const label = gif ? tr('帧分辨率') : svg ? tr('参考分辨率') : tr('分辨率')
  return (
    <div className="group resolution">
      <div className="row between">
        <span>{tr('画面比例')}</span>
        {!gif && (
          <div className="quick4k">
            <button
              type="button"
              aria-pressed={size === landscape4K}
              onClick={() => choose(landscape4K)}
              title="3840 × 2160 · 16:9"
            >
              {tr('4K 横版')}
            </button>
            <button
              type="button"
              aria-pressed={size === portrait4K}
              onClick={() => choose(portrait4K)}
              title="2160 × 3840 · 9:16"
            >
              {tr('4K 竖版')}
            </button>
          </div>
        )}
      </div>
      <div className="ratios">
        {ratios.slice(0, shapes.length).map((r, i) => (
          <button
            type="button"
            key={r.name}
            title={pretty(sizeFor(r))}
            aria-pressed={ratio === r}
            onClick={() => choose(sizeFor(r))}
          >
            <span>
              <i style={{ width: shapes[i][0], height: shapes[i][1] }} />
            </span>
            {r.name}
          </button>
        ))}
        <button
          type="button"
          aria-label={
            extra || !ratio
              ? tr('更多比例，当前') + (auto ? tr('自动') : aspectName || tr('自定义'))
              : tr('更多')
          }
          aria-expanded={more}
          aria-pressed={Boolean(extra || !ratio)}
          onClick={() => setMore(!more)}
        >
          <span>
            <Ellipsis />
          </span>
          {auto ? tr('自动') : extra ? aspectName : !ratio ? tr('自定') : tr('更多')}
        </button>
      </div>
      {more && (
        <>
          <div className="extraSize row wrap">
            {ratios.slice(shapes.length).map((r) => (
              <button
                type="button"
                key={r.name}
                aria-pressed={r === ratio}
                title={pretty(sizeFor(r))}
                onClick={() => choose(sizeFor(r))}
              >
                {aspectLabels[r.name] || r.name}
              </button>
            ))}
          </div>
          {!gif && (
            <div className="row wrap presetScene">
              <span className="selectBox fill">
                <select aria-label={tr('使用场景')} value="" onChange={(e) => choose(e.target.value)}>
                  <option value="" disabled>
                    {tr('按用途选择尺寸')}
                  </option>
                  {scenes.map(([label, v]) => (
                    <option key={label} value={v}>
                      {tr(label)} · {pretty(v)}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </span>
              {pro && !manual && (
                <button
                  className="link"
                  type="button"
                  disabled={auto || !!sizeError(size, false)}
                  onClick={togglePin}
                >
                  {pinned ? tr('取消收藏') : tr('收藏尺寸')}
                </button>
              )}
            </div>
          )}
          {!gif && pins.length > 0 && (
            <div className="row wrap sizePins">
              {pins.map((value) => (
                <button type="button" key={value} className="addRef" onClick={() => choose(value)}>
                  {pretty(value)}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <div className="resRow">
        <span className="row">
          <label htmlFor="resolution">{label}</label>
          <button
            type="button"
            className="resHelp"
            aria-label={tr('分辨率说明')}
            onClick={() => setInfo(true)}
          >
            <Info />
          </button>
        </span>
        <span className="selectBox">
          <select
            id="resolution"
            value={manual ? 'custom' : size}
            onChange={(e) => {
              const v = e.target.value
              if (v === 'custom') input(auto ? (gif ? current.gif : current.standard) : size)
              else choose(v)
            }}
          >
            {options.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
            <option value="auto">{tr('自动 · 由模型决定')}</option>
            <option value="custom">{tr('自定义宽高')}</option>
          </select>
          <ChevronDown />
        </span>
        {!gif && (
          <button
            type="button"
            className="maxSize"
            disabled={!maximum}
            title={maximum ? tr('保持比例，选用 ') + pretty(maximum) : tr('请先选择画面比例或输入有效宽高')}
            aria-pressed={!!maximum && size === maximum}
            onClick={() => choose(maximum)}
          >
            {tr('最高')}
          </button>
        )}
      </div>
      {manual && (
        <div className="row dims">
          <Scan />
          <input
            type="number"
            aria-label={tr('自定义宽度')}
            min={step}
            max={maxEdge}
            step={step}
            value={width}
            placeholder={tr('宽')}
            onChange={(e) => typeEdge(e.target.value, true)}
          />
          <button
            title={tr('交换宽高')}
            aria-label={tr('交换宽高')}
            type="button"
            onClick={() => {
              if (lock) setLock(1 / lock)
              input(height + 'x' + width)
            }}
          >
            <ArrowLeftRight />
          </button>
          <input
            type="number"
            aria-label={tr('自定义高度')}
            min={step}
            max={maxEdge}
            step={step}
            value={height}
            placeholder={tr('高度')}
            onChange={(e) => typeEdge(e.target.value, false)}
          />
          px
        </div>
      )}
      {manual && (
        <div className="row between wrap resExtras">
          <label className="row" title={tr('按比例联动输入，另一边取整到 16 的倍数')}>
            <input
              type="checkbox"
              checked={!!lock}
              disabled={!validPair && !lock}
              onChange={(e) => setLock(e.target.checked ? w / h : undefined)}
            />
            {tr('锁定比例')}
          </label>
          {validPair && !!sizeError(size, gif) && (
            <button
              type="button"
              className="link"
              onClick={() =>
                input(
                  gif
                    ? [w, h].map((n) => Math.max(16, Math.min(3840, Math.round(n / 16) * 16))).join('x')
                    : fitSize(w, h),
                )
              }
            >
              {tr('修正尺寸')}
            </button>
          )}
          {pro && !gif && (
            <button type="button" className="link" disabled={!!sizeError(size, false)} onClick={togglePin}>
              {pinned ? tr('取消收藏') : tr('收藏尺寸')}
            </button>
          )}
        </div>
      )}
      {!gif && rw > 0 && rh > 0 && (
        <div className="row between wrap resExtras">
          <span>
            {tr('首图 ')}
            {rw} × {rh}
          </span>
          <div className="row">
            <button
              type="button"
              className="link"
              title={tr('使用接近首图实际宽高的合法尺寸')}
              onClick={() => choose(fitSize(rw, rh))}
            >
              {tr('匹配尺寸')}
            </button>
            <button
              type="button"
              className="link"
              title={tr('按首图比例适配当前分辨率，必要时取最近合法宽高')}
              onClick={() => {
                const scale = validPair ? Math.max(w, h) / Math.max(rw, rh) : 1
                choose(fitSize(rw * scale, rh * scale))
              }}
            >
              {tr('跟随比例')}
            </button>
          </div>
        </div>
      )}
      {pro && validPair && !gif && (
        <div className="row between wrap resExtras">
          <span>
            {((w * h) / 1e6).toFixed(2)}
            {tr(' MP · 上限的 ')}
            {(((w * h) / maxPixels) * 100).toFixed(1)}%
          </span>
          {manual && !maximum && (
            <button className="link" type="button" onClick={() => choose(fitSize(w, h, true))}>
              {tr('近似比例最高')}
            </button>
          )}
        </div>
      )}
      {info && (
        <Modal title={tr('分辨率说明')} onClose={() => setInfo(false)}>
          <div className="stack help">
            <p>
              <b>{tr('分辨率')}</b>
              {tr('决定图片的像素宽高，')}
              <b>{tr('画质')}</b>
              {tr('控制渲染细节。两项可以分别选择。')}
            </p>
            <p>
              {tr(
                '点击「最高」会保留当前画面比例，选取该比例支持的最大尺寸。更换预设比例时会保留分辨率档位。',
              )}
            </p>
            <div className="infobox">
              {tr('横版 4K 为 3840 × 2160，竖版 4K 为 2160 × 3840，正方形最大为 2880 × 2880。')}
            </div>
            <p>
              {tr(
                '静态图的宽高均须为 16 的倍数，单边最多 3840 像素，长边最多为短边的 3 倍。总像素须在 655,360 至 8,294,400 之间。选择「自动」时由模型决定尺寸和比例。',
              )}
            </p>
            <p>
              {tr(
                '更多比例中可按用途选择尺寸。首图比例与 API 限制冲突时，会取最接近的合法宽高。锁定比例可联动输入宽高，另一边会按 16 像素取整。',
              )}
            </p>
            <p>
              {tr('SVG 的尺寸用于生成参考位图。GIF 按帧计算，另受帧数和总像素限制，建议使用自动尺寸。')}
            </p>
            <a
              href="https://developers.openai.com/api/docs/guides/image-generation#size-and-quality-options"
              target="_blank"
              rel="noreferrer"
            >
              {tr('OpenAI 尺寸与画质说明')}
            </a>
          </div>
        </Modal>
      )}
    </div>
  )
}
