import { tr, language } from './i18n.ts'
import { useState, useRef, useMemo, type ReactNode } from 'react'
import {
  SlidersHorizontal,
  ChevronDown,
  Dices,
  RotateCcw,
  Sparkles,
  LoaderCircle,
  Settings2,
  Zap,
  Layers,
  Aperture,
  Info,
} from 'lucide-react'
import { type Settings, estimate, validate } from './api'
import { defaults, dollars } from './studio'
import { Modal, Select } from './ui'
import { grants } from './storage'
import { References, useDimensions } from './References'
import './composer.css'
import Resolution from './ResolutionPicker'

const qualities = (): [Settings['quality'], string][] => [
  ['auto', tr('自动')],
  ['low', tr('低')],
  ['medium', tr('中')],
  ['high', tr('高')],
  ['xhigh', tr('超高')],
  ['max', tr('最高')],
]
const nums = (n: number, start = 1, suffix = ''): [number, string][] =>
  Array.from({ length: n }, (_, i) => [
    start + i,
    start +
      i +
      (start + i === 1 && suffix === tr(' 张') && ['en', 'es'].includes(language()) ? tr(' 张图') : suffix),
  ])

export type Draft = {
  settings: Settings
  prompt: string
  images: File[]
  markup?: File
  mask?: File
  references?: (File | string)[]
  roles?: string[]
  strictMask?: boolean
  previous_request_id?: string
  encrypted_edit_state?: string
}

export function buildPrompt(draft: Draft) {
  const lines = (draft.references ?? draft.images).flatMap((_, i) => {
    const role = draft.roles?.[i]?.trim()
    return role ? [tr('图 ') + (i + 1) + ' · ' + role] : []
  })
  if (!draft.prompt.trim() || !lines.length) return draft.prompt.trim()
  return lines.join('\n') + '\n\n' + draft.prompt.trim()
}
type Props = {
  draft: Draft
  change: (d: Partial<Draft>) => void
  inspiration: () => void
  notify: (s: string) => void
  busy: boolean
  run: () => void
  stop: () => void
  active: boolean
  pro?: boolean
  tools?: ReactNode
  footer?: ReactNode
  pickReferences?: () => void
  queued?: boolean
  chat?: boolean
  demo?: boolean
  previewing?: boolean
  publicSite?: boolean
  background?: boolean
}
export function Composer({
  draft,
  change,
  inspiration,
  notify,
  busy,
  run,
  stop,
  active,
  pro = false,
  tools,
  footer,
  pickReferences,
  queued = false,
  chat = false,
  demo = false,
  previewing = false,
  publicSite = false,
  background = false,
}: Props) {
  const { prompt, images, mask } = draft
  const s = useMemo(
    () => (background ? { ...draft.settings, stream: false, partial_images: 0 } : draft.settings),
    [draft.settings, background],
  )
  const refs = draft.references ?? images
  const encrypted = !!draft.encrypted_edit_state
  const firstSize = useDimensions(refs[0])
  const still = demo || encrypted || !!draft.strictMask
  const [sizeReset, setSizeReset] = useState(0)
  const stillSize = useRef(defaults.size)
  const [help, setHelp] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const advancedRef = useRef<HTMLDivElement>(null)
  const set = (patch: Partial<Settings>) => {
    const next = { ...s, ...patch }
    const release = draft.strictMask && (next.size !== firstSize || next.output_format !== 'png')
    if (release) notify(tr('尺寸或格式已更改，已关闭严格保留。'))
    change({ settings: next, ...(release && { strictMask: false }) })
  }
  const cost = estimate(s)
  const { output_format: format } = s
  const gif = format === 'gif',
    svg = format === 'svg'
  const noStream = demo || background || gif || svg || s.n > 1 || chat || encrypted
  const fieldError = useMemo(
    () => validate(s, 'x', refs, draft.markup, mask),
    [s, refs, draft.markup, mask, language()],
  )
  const error =
    fieldError ||
    (draft.strictMask && firstSize && (s.output_format !== 'png' || s.size !== firstSize)
      ? tr('严格保留需要使用首图尺寸并选择 PNG。')
      : '') ||
    (Array.from(buildPrompt(draft)).length > 32000 ? tr('含参考图用途在内，提示词最多 32,000 字。') : '')
  const timing = Math.round(s.frame_duration_ms / 10) * 10
  const pixels =
    s.size
      .split('x')
      .map(Number)
      .reduce((a, b) => a * b, 1) *
    s.frame_count *
    s.n
  function setFormat(output_format: Settings['output_format']) {
    const adjusted: Partial<Settings> = { output_format }
    if (output_format === 'svg') adjusted.n = 1
    if (['jpeg', 'gif'].includes(output_format) && s.background === 'transparent')
      adjusted.background = 'auto'
    if (output_format === 'gif') {
      stillSize.current = s.size
      adjusted.size = 'auto'
    } else if (gif) adjusted.size = stillSize.current
    set(adjusted)
  }
  return (
    <section className="card composer" aria-label={tr('创作设置')}>
      <div className="row between sectionhead">
        <h2>
          <SlidersHorizontal />
          {tr('创作设置')}
        </h2>
        <button
          className="link muted"
          disabled={busy}
          onClick={() => {
            change({ settings: { ...defaults }, strictMask: false })
            setSizeReset((n) => n + 1)
            stillSize.current = defaults.size
            setAdvanced(false)
            notify(tr('参数已重置，提示词和参考图已保留'))
          }}
        >
          <RotateCcw />
          {tr('重置')}
        </button>
      </div>
      <fieldset className="fields" disabled={busy}>
        <div className="group">
          <div className="row between">
            <label htmlFor="prompt">{tr('提示词')}</label>
            <div className="row wrap promptLinks">
              {tools}
              <button className="link" onClick={inspiration}>
                <Dices />
                {tr('随机灵感')}
              </button>
            </div>
          </div>
          <References
            {...{ draft, change, active, notify, busy, pro, chat, publicSite, pickReferences, firstSize }}
          >
            <textarea
              id="prompt"
              value={prompt}
              placeholder={
                demo
                  ? tr('可以试写提示词。预览始终使用选中的示例图。')
                  : tr('描述画面中的主体、场景、光线和风格…')
              }
              onChange={(e) => {
                const units = Array.from(e.target.value)
                if (units.length > 32000) notify(tr('最多保留前 32,000 个字符'))
                change({ prompt: units.slice(0, 32000).join('') })
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  run()
                }
              }}
            />
          </References>
          {footer}
        </div>
        <div className="modelField">
          <button
            type="button"
            className="helpButton"
            onClick={() => setHelp(true)}
            aria-label={tr('模型与费用说明')}
            title={tr('模型与费用说明')}
          >
            <Info />
          </button>
          <Select<Settings['model']>
            label={tr('模型')}
            value={s.model}
            icon={<Aperture className="modelIcon" />}
            options={[
              ['gpt-image-2.6-flare', 'GPT Image 2.6 Flare'],
              ['gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst'],
            ]}
            change={(model) => set({ model })}
          />
        </div>
        <Resolution
          key={sizeReset + (gif ? '-gif' : '-image')}
          size={s.size}
          pro={pro}
          reference={firstSize}
          format={format}
          onSize={(size) => set({ size })}
        />
        {error && (
          <div role="alert" className="bad">
            {error}
          </div>
        )}
        <div className="pair">
          <Select
            label={tr('画质')}
            value={s.quality}
            options={qualities()}
            change={(quality) => set({ quality })}
            icon={<Zap />}
          />
          <Select
            label={tr('生成数量')}
            value={s.n}
            options={nums(10, 1, tr(' 张'))}
            change={(n) => set({ n })}
            disabled={publicSite || svg || chat || encrypted}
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
              {pro ? tr('高级设置') : tr('更多设置')}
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
                  label={tr('格式')}
                  value={format}
                  change={setFormat}
                  options={
                    [
                      ['png', 'PNG'],
                      ['jpeg', 'JPEG'],
                      ['webp', 'WebP'],
                      ...(!still ? [['svg', 'SVG'] as const] : []),
                      ...(!still && !mask ? [['gif', 'GIF'] as const] : []),
                    ] as [Settings['output_format'], string][]
                  }
                />
                <Select<Settings['background']>
                  label={tr('背景')}
                  value={s.background}
                  change={(background) => set({ background })}
                  options={
                    gif || format === 'jpeg'
                      ? [
                          ['auto', tr('自动')],
                          ['opaque', tr('不透明')],
                        ]
                      : [
                          ['auto', tr('自动')],
                          ['opaque', tr('不透明')],
                          ['transparent', tr('透明')],
                        ]
                  }
                />
              </div>
              {(format === 'webp' || format === 'jpeg') && (
                <label>
                  {tr('压缩参数 ')}
                  {s.output_compression}%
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
                  label={tr('构图复杂度')}
                  value={s.complexity}
                  options={[
                    ['low', tr('低')],
                    ['medium', tr('中')],
                    ['high', tr('高')],
                  ]}
                  change={(complexity) => set({ complexity })}
                />
                <Select
                  label={tr('流式预览')}
                  value={noStream || s.stream === false ? 0 : s.partial_images}
                  disabled={noStream}
                  options={[[0, tr('停用')], ...nums(3, 1, tr(' 张'))]}
                  change={(partial_images) =>
                    set({ partial_images, stream: partial_images > 0 || (pro && !!s.stream) })
                  }
                />
              </div>
              {pro && !demo && (
                <>
                  <div className="pair">
                    <Select
                      label={tr('传输方式')}
                      value={!noStream && (s.stream ?? s.partial_images > 0) ? 'sse' : 'json'}
                      disabled={noStream}
                      options={[
                        ['json', tr('普通请求')],
                        ['sse', tr('流式传输')],
                      ]}
                      change={(mode) =>
                        set({
                          stream: mode === 'sse',
                          partial_images: mode === 'json' ? 0 : s.partial_images,
                        })
                      }
                    />
                    <Select<'low' | 'auto'>
                      label={tr('内容审核')}
                      disabled={publicSite}
                      value={s.moderation || 'auto'}
                      options={[
                        ['auto', tr('标准')],
                        ['low', tr('较宽松')],
                      ]}
                      change={(moderation) => set({ moderation })}
                    />
                  </div>
                  {s.moderation === 'low' && (
                    <small className="muted">{tr('较宽松级别仍受平台安全政策约束。')}</small>
                  )}
                  {!publicSite && !chat && !encrypted && (refs.length > 0 || draft.previous_request_id) && (
                    <div className="group">
                      <label className="row proOption">
                        <input
                          type="checkbox"
                          checked={!!s.store}
                          onChange={(e) => set({ store: e.target.checked })}
                        />
                        {tr('允许 OpenAI 保存本次编辑')}
                      </label>
                      <small className="muted">
                        {tr(
                          '仅限已开通的项目。可通过请求编号续编，整组编号从首次保存起 30 天到期。零数据保留项目请使用本地连续编辑。',
                        )}
                      </small>
                    </div>
                  )}
                  <details className="expertConfig">
                    <summary>{tr('匿名安全标识（可选）')}</summary>
                    <input
                      type="text"
                      maxLength={128}
                      value={s.safety_identifier || ''}
                      aria-label={tr('匿名安全标识')}
                      placeholder={tr('请勿填写密钥或个人信息')}
                      autoComplete="off"
                      onChange={(e) => {
                        const id = e.target.value.trim()
                        if (!id || /^(?!.*sk-)[a-z0-9_.:-]{1,128}$/i.test(id))
                          set({ safety_identifier: id })
                      }}
                    />
                    <div className="row wrap">
                      <button
                        className="link"
                        onClick={() => set({ safety_identifier: crypto.randomUUID() })}
                      >
                        {tr('生成匿名编号')}
                      </button>
                      <button className="link muted" onClick={() => set({ safety_identifier: '' })}>
                        {tr('清除编号')}
                      </button>
                    </div>
                  </details>
                </>
              )}
              {svg && !publicSite && (
                <label className="inputLabel">
                  {tr('SVG 编写模型（可选）')}
                  <input
                    autoComplete="off"
                    placeholder={tr('仅已开通模型选择的项目填写 ID')}
                    maxLength={100}
                    value={s.svg_model || ''}
                    onChange={(e) => {
                      const id = e.target.value.trim()
                      if (!id || /^(?!sk-)[a-zA-Z0-9._:-]{1,100}$/.test(id))
                        set({ svg_model: id, ...(!id && { svg_effort: '' }) })
                    }}
                  />
                </label>
              )}
              {svg && !publicSite && (pro || !!s.svg_effort) && (
                <Select
                  label={tr('SVG 编写推理强度')}
                  disabled={!s.svg_model}
                  value={s.svg_effort || ''}
                  options={[
                    ['', tr('使用模型默认值')],
                    ['none', tr('无')],
                    ['minimal', tr('极低')],
                    ['low', tr('低')],
                    ['medium', tr('中')],
                    ['high', tr('高')],
                    ['xhigh', tr('超高')],
                    ['max', tr('最高')],
                  ]}
                  change={(svg_effort) => set({ svg_effort })}
                />
              )}
              {gif && (
                <div className="pair">
                  <Select
                    label={tr('帧数')}
                    value={s.frame_count}
                    options={nums(15, 2)}
                    change={(frame_count) => set({ frame_count })}
                  />
                  <label className="inputLabel">
                    {tr('每帧毫秒数')}
                    <input
                      type="number"
                      min={20}
                      max={2000}
                      step={10}
                      value={s.frame_duration_ms || ''}
                      onChange={(e) => set({ frame_duration_ms: +e.target.value })}
                      onBlur={() => {
                        if (
                          timing >= 20 &&
                          timing <= 2000 &&
                          s.frame_duration_ms >= 20 &&
                          s.frame_duration_ms <= 2000
                        )
                          set({ frame_duration_ms: timing })
                      }}
                    />
                  </label>
                </div>
              )}
              {gif && timing >= 20 && (
                <div className="group">
                  <div className="row wrap">
                    {[
                      [500, tr('慢速')],
                      [200, tr('标准')],
                      [100, tr('流畅')],
                      [50, tr('快速')],
                    ].map(([ms, label]) => (
                      <button
                        type="button"
                        className="addRef"
                        key={ms}
                        aria-pressed={timing === ms}
                        onClick={() => set({ frame_duration_ms: Number(ms) })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <small className="muted">
                    {((s.frame_count * timing) / 1000).toFixed(2)}
                    {tr(' 秒 / 循环 · ')}
                    {+(1000 / timing).toFixed(1)} FPS ·{' '}
                    {isFinite(pixels) ? (pixels / 1e6).toFixed(2) + tr(' MP / 批') : tr('自动尺寸')}
                  </small>
                  {s.size !== 'auto' && (
                    <small className="muted">
                      {tr('总像素受项目与模型限制，若超限请缩小帧尺寸、减少帧数或生成数量。')}
                    </small>
                  )}
                </div>
              )}
              <p className="muted">
                {demo
                  ? tr('预览只应用尺寸、格式和压缩设置。')
                  : gif
                    ? tr('GIF 需要项目权限。建议自动尺寸，在提示词中描述运动和循环方式。')
                    : svg
                      ? tr('SVG 需要项目权限，每次限一张，矢量化另计费。推理档位取决于编写模型。')
                      : background
                        ? tr('后台生成只返回成图。如需流式预览，请在设置中关闭后台生成。')
                        : chat || encrypted
                          ? tr('此模式限单张，暂不使用流式预览。')
                          : tr('单张静态图可选 1–3 张预览，每张约 $0.003。') +
                            (pro ? tr('流式传输关闭预览时仅接收成图。') : '')}
              </p>
            </div>
          )}
        </div>
      </fieldset>
      {busy ? (
        <button className="secondary generate" onClick={stop}>
          <LoaderCircle className="spin" />
          {tr('停止等待')}
        </button>
      ) : (
        <button className="primary generate" disabled={!!error || previewing} onClick={run}>
          {previewing ? <LoaderCircle className="spin" /> : <Sparkles />}
          {demo
            ? tr('预览示例图')
            : queued
              ? tr('加入队列')
              : chat
                ? tr('发送消息')
                : refs.length || draft.previous_request_id
                  ? tr('编辑图像')
                  : tr('生成图像')}
          <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} ↵</kbd>
        </button>
      )}
      <div className="price">
        {demo ? (
          <button onClick={() => setHelp(true)}>
            {tr('免费预览 · 查看模型与费用说明')} <Info />
          </button>
        ) : busy ? (
          tr('停止等待后，已提交的任务仍可能计费。')
        ) : (
          <>
            <button
              onClick={() => setHelp(true)}
              title={tr('根据设置估算本次输出，含所选预览，不含提示词或参考图。最终以 OpenAI 账单为准。')}
            >
              {cost === null ? tr('费用按实际用量结算') : tr('预计输出费 ') + dollars(cost)} <Info />
            </button>
            <a href={grants} target="_blank" rel="noreferrer">
              {tr('查看额度')}
            </a>
          </>
        )}
      </div>
      {help && (
        <Modal title={tr('模型与费用说明')} onClose={() => setHelp(false)}>
          <div className="stack help">
            <p>
              <b>Flare</b>
              {tr(' 适合快速试构图和配色。先用低画质生成一张，确定方向后再提高画质。')}
            </p>
            <p>
              <b>Sunburst</b>
              {tr(' 适合精细编辑、文字排版与复杂画面。点「参考图」添加图片即可切换到编辑模式。')}
            </p>
            <p>
              <b>{tr('画质')}</b>
              {tr(' 控制细节。设置里的')}
              <b>{tr('构图复杂度')}</b>
              {tr('控制规划程度。只改一处时可以调低，复杂布局建议选高。')}
            </p>
            <div className="infobox">
              <Info />
              <p>
                {tr(
                  '两款模型的标准单价相同。输出费用按画质、尺寸、张数和预览估算。提示词和参考图输入另计，自动参数、SVG 和 GIF 请以实际账单为准。',
                )}
              </p>
            </div>
            {!(gif || svg) && (
              <details className="qualityCosts" open={pro}>
                <summary>{tr('对比不同画质的输出费用')}</summary>
                {s.size === 'auto' ? (
                  <p>{tr('先选择具体分辨率即可估算各档位的图片输出费用。')}</p>
                ) : (
                  <>
                    <p className="muted">
                      {s.size.replace('x', ' × ')}
                      {tr(' · 含所选预览，不含输入及主模型费用')}
                    </p>
                    <table>
                      <thead>
                        <tr>
                          <th>{tr('画质')}</th>
                          <th>{tr('单张')}</th>
                          {s.n !== 1 && (
                            <th>
                              {tr('本批 ')}
                              {s.n}
                              {tr(' 张')}
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {qualities()
                          .slice(1)
                          .map(([quality, label]) => {
                            const single = estimate({
                              ...s,
                              quality,
                              n: 1,
                              ...(s.n !== 1 && { partial_images: 0 }),
                            })
                            const total = estimate({ ...s, quality })
                            return (
                              <tr key={quality} aria-current={quality === s.quality ? 'true' : undefined}>
                                <th scope="row">{label}</th>
                                <td>{single === null ? '—' : '$' + single.toFixed(5)}</td>
                                {s.n !== 1 && <td>{total === null ? '—' : '$' + total.toFixed(5)}</td>}
                              </tr>
                            )
                          })}
                      </tbody>
                    </table>
                  </>
                )}
              </details>
            )}
            <div className="row between">
              <a
                href="https://developers.openai.com/api/docs/guides/image-generation#calculating-costs"
                target="_blank"
                rel="noreferrer"
              >
                {tr('官方费用估算器')}
              </a>
              <a href="https://platform.openai.com/usage" target="_blank" rel="noreferrer">
                {tr('查看实际用量')}
              </a>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
