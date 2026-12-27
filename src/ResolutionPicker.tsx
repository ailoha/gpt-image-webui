import { useState } from 'react'
import { ArrowLeftRight, ChevronDown, Ellipsis, Info, Scan } from 'lucide-react'
import { Modal } from './ui'
import {
  labels,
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
}

export default function Resolution({ size, format, onSize }: Props) {
  const gif = format === 'gif',
    svg = format === 'svg'
  const [more, setMore] = useState(false)
  const [info, setInfo] = useState(false)
  // Retain the width and height fields while typing, even when an intermediate
  // value matches a preset. Only the API's size string needs to be persisted.
  const [manualSize, setManualSize] = useState<string>()
  const auto = size === 'auto'
  const aspect = ratioOf(size)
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
        ? [[maximum, '最高 · ' + pretty(maximum)]]
        : []
      : gif
        ? [[current.gif, pretty(current.gif) + ' / 帧']]
        : levels.map((l) => [current[l], labels[l] + ' · ' + pretty(current[l])])
  function choose(value: string) {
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
  const label = gif ? '帧分辨率' : svg ? '参考分辨率' : '分辨率'
  return (
    <div className="group resolution">
      <div className="row between">
        <span>画面比例</span>
        {!gif && (
          <div className="quick4k">
            <button
              type="button"
              aria-pressed={size === landscape4K}
              onClick={() => choose(landscape4K)}
              title="3840 × 2160 · 16:9"
            >
              4K 横版
            </button>
            <button
              type="button"
              aria-pressed={size === portrait4K}
              onClick={() => choose(portrait4K)}
              title="2160 × 3840 · 9:16"
            >
              4K 竖版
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
            extra || !ratio ? '更多比例，当前' + (auto ? '自动' : ratio?.name || '自定义') : '更多'
          }
          aria-expanded={more}
          aria-pressed={Boolean(extra || !ratio)}
          onClick={() => setMore(!more)}
        >
          <span>
            <Ellipsis />
          </span>
          {auto ? '自动' : extra ? ratio.name : !ratio ? '自定' : '更多'}
        </button>
      </div>
      {more && (
        <div className="extraSize row wrap">
          {ratios.slice(shapes.length).map((r) => (
            <button
              type="button"
              key={r.name}
              aria-pressed={r === ratio}
              title={pretty(sizeFor(r))}
              onClick={() => choose(sizeFor(r))}
            >
              {r.name}
            </button>
          ))}
        </div>
      )}
      <div className="resRow">
        <span className="row">
          <label htmlFor="resolution">{label}</label>
          <button type="button" className="resHelp" aria-label="分辨率说明" onClick={() => setInfo(true)}>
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
            <option value="auto">自动 · 由模型决定</option>
            <option value="custom">自定义宽高</option>
          </select>
          <ChevronDown />
        </span>
        {!gif && (
          <button
            type="button"
            className="maxSize"
            disabled={!maximum}
            title={maximum ? '保持比例，选用 ' + pretty(maximum) : '请先选择画面比例或输入有效宽高'}
            aria-pressed={!!maximum && size === maximum}
            onClick={() => choose(maximum)}
          >
            最高
          </button>
        )}
      </div>
      {manual && (
        <div className="row dims">
          <Scan />
          <input
            type="number"
            aria-label="自定义宽度"
            min={step}
            max={maxEdge}
            step={step}
            value={width}
            placeholder="宽"
            onChange={(e) => input(e.target.value + 'x' + height)}
          />
          <button
            title="交换宽高"
            aria-label="交换宽高"
            type="button"
            onClick={() => input(height + 'x' + width)}
          >
            <ArrowLeftRight />
          </button>
          <input
            type="number"
            aria-label="自定义高度"
            min={step}
            max={maxEdge}
            step={step}
            value={height}
            placeholder="高"
            onChange={(e) => input(width + 'x' + e.target.value)}
          />
          px
        </div>
      )}
      {info && (
        <Modal title="分辨率说明" onClose={() => setInfo(false)}>
          <div className="stack help">
            <p>
              <b>分辨率</b>决定图片的像素宽高，<b>画质</b>控制渲染细节。两项可以分别选择。
            </p>
            <p>
              点击「最高」会保留当前画面比例，选取该比例支持的最大尺寸。更换预设比例时会保留分辨率档位。
            </p>
            <div className="infobox">
              横版 4K 为 3840 × 2160，竖版 4K 为 2160 × 3840，正方形最大为 2880 × 2880。
            </div>
            <p>
              静态图的宽高均须为 16 的倍数，单边最多 3840 像素，长边最多为短边的 3 倍。总像素须在 655,360 至
              8,294,400 之间。选择「自动」时由模型决定尺寸和比例。
            </p>
            <p>SVG 的尺寸用于生成参考位图。GIF 按帧计算，另受帧数和总像素限制，建议使用自动尺寸。</p>
            <a
              href="https://developers.openai.com/api/docs/guides/image-generation#size-and-quality-options"
              target="_blank"
              rel="noreferrer"
            >
              OpenAI 尺寸与画质说明
            </a>
          </div>
        </Modal>
      )}
    </div>
  )
}
