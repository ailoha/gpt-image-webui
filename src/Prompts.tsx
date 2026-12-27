import { useEffect, useRef, useState } from 'react'
import { Star, Trash2 } from 'lucide-react'
import { Modal, Select } from './ui'
import { assistPrompt } from './assistant'
import { interpolate, parseLocal, writeLocal, saveFile } from './workflow'
import { describeError, type JobState } from './useJobs'
import type { Draft } from './Composer'
import { validate, type Settings, type ApiContext } from './api'
type Entry = { name: string; category: string; value: string; favorite?: boolean; settings?: Settings }
const defaultEntries: Entry[] = [
  {
    name: '商品摄影',
    category: '摄影',
    value:
      '为{产品名称}拍摄一张正面商品照，主体居中，{背景颜色}背景，柔和棚拍光线，保留产品原本的材质、包装文字和结构。',
  },
  {
    name: '书籍封面',
    category: '设计',
    value:
      '竖版封面，书名准确写作「{书名}」，作者「{作者}」。用{主题}作为单一视觉中心，标题与图案不重叠，保留充足留白。',
  },
  {
    name: '局部修改',
    category: '编辑',
    value: '只修改图 1 的{区域}，替换成{目标}。保持其余部分的构图、细节、光照与色调。',
  },
]
const labels = ['主体', '场景', '构图', '镜头', '光线', '色彩', '风格', '画面文字', '保留要求', '排除要求']
const instructions = {
  润色: '润色中文提示，保留原意，明确物体和位置关系。',
  翻译: '把提示词翻译成自然英文，保留所有指定在图中呈现的原文不变。',
  扩写: '扩写构图、氛围、光线、材质和空间关系。',
  精简: '去掉重复与矛盾表达，保留重点，尽量简短。',
  看图反推: '从所附参考图中提炼主体、镜头、构图、色彩和光照，生成可复现其视觉特征的中文提示词。',
  多种风格: '基于同一个主体，输出三种不同风格的完整提示词，每条独占一行，不要编号。',
  适配生成设置:
    '按当前图片参数完善提示，透明背景需真实 alpha，SVG 需静态路径，GIF 明确动作和循环。图片编辑明确要改变和保留的元素。仅使用适用要求。',
}
export const defaultMain = 'gpt-5.4-mini'
export function ModelField({ model, set }: { model: string; set: (v: string) => void }) {
  return (
    <label className="inputLabel">
      主模型
      <input
        list="wk-models"
        value={model}
        placeholder={defaultMain}
        maxLength={80}
        onChange={(e) => {
          if (!/^sk-/i.test(e.target.value.trim()) && /^[\w.:-]*$/.test(e.target.value)) set(e.target.value)
        }}
      />
      <datalist id="wk-models">
        <option value={defaultMain} />
        <option value="gpt-5.4" />
      </datalist>
    </label>
  )
}
export function useDrafts(prompt: string, auto: boolean) {
  useEffect(() => {
    if (!auto) return
    const id = setTimeout(() => {
      const entries = parseLocal<string[]>('history', [])
      if (prompt.trim() && prompt !== entries[0])
        writeLocal('history', [prompt, ...entries.filter((t) => t !== prompt)].slice(0, 24))
      writeLocal('draft', prompt)
    }, 850)
    return () => clearTimeout(id)
  }, [prompt, auto])
}
export default function Prompts({
  draft,
  apply,
  close,
  token,
  context,
  model,
  setModel,
  log,
  auto,
  toggle,
  pro,
  limitsEnabled,
  blocked,
}: {
  draft: Draft
  apply: (v: string, s?: Settings) => void
  close: () => void
  token: string
  context: ApiContext
  model: string
  setModel: (v: string) => void
  log: JobState['logText']
  auto: boolean
  toggle: (b: boolean) => void
  pro: boolean
  limitsEnabled: boolean
  blocked: string
}) {
  const [tab, tabTo] = useState('模板')
  const [list, update] = useState<Entry[]>(() => parseLocal('templates', defaultEntries))
  const [name, setName] = useState(''),
    [cat, category] = useState('个人')
  const [text, edit] = useState(draft.prompt)
  const [vars, setVars] = useState<Record<string, string>>({})
  const [fields, set] = useState<Record<string, string>>({})
  const [search, filter] = useState('')
  const [withSettings, include] = useState(false)
  const [loaded, load] = useState<Settings>()
  const [error, warn] = useState('')
  const [mode, action] = useState<keyof typeof instructions>('润色')
  const [history, reload] = useState(() => parseLocal<string[]>('history', []))
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const keys = [...new Set([...text.matchAll(/\{([^{}\n]{1,50})\}/g)].map((m) => m[1]))]
  function save(items: Entry[]) {
    if (!writeLocal('templates', items)) return warn('无法保存，请检查浏览器空间')
    update(items)
    warn('')
  }
  function pick(v: Entry) {
    edit(v.value)
    setVars({})
    setName(v.name)
    category(v.category)
    load(v.settings)
    include(!!v.settings)
  }
  async function optimize() {
    if (!token) return warn('请先在首页配置 API Key。')
    if (!model) return warn('请选择主模型。')
    if (mode === '看图反推' && !draft.images.length) return warn('请先在创作台添加本地参考图。')
    if (!text.trim() && mode !== '看图反推') return warn('请先输入提示词。')
    if (blocked) return warn(blocked)
    if (limitsEnabled && !confirm('文字和视觉主模型费用未知，可能超过本地预算。确认调用？')) return
    const controller = new AbortController()
    const start = Date.now(),
      clientId = crypto.randomUUID()
    request.current = controller
    setBusy(true)
    warn('')
    try {
      const r = await assistPrompt({
        ...context,
        key: token,
        signal: controller.signal,
        mainModel: model,
        prompt: interpolate(text, vars),
        images: mode === '看图反推' ? draft.images : [],
        clientId,
        instruction:
          instructions[mode] +
          ' 仅返回可直接使用的提示词。图片模型和设置为 ' +
          [
            draft.settings.model,
            draft.settings.output_format,
            draft.settings.size,
            draft.settings.background,
          ].join(' · '),
      })
      log(r.meta, start, model)
      edit(r.text)
      setVars({})
    } catch (e) {
      log({ clientId }, start, model, true)
      warn(controller.signal.aborted ? '已停止等待，已发生的用量仍可能计费。' : describeError(e))
    } finally {
      setBusy(false)
      request.current = null
    }
  }
  return (
    <Modal title="提示词工作室" wide onClose={close}>
      <div className="wk-stack">
        <div className="wk-tabs">
          {(pro ? ['模板', '结构化', 'AI 助手', '草稿'] : ['模板', '草稿']).map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                tabTo(t)
                warn('')
              }}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="wu-cols">
          <div className="wk-stack">
            {tab === '模板' && (
              <>
                <input
                  className="wk-input"
                  value={search}
                  placeholder="搜索模板或分类"
                  onChange={(e) => filter(e.target.value)}
                />
                <div className="wp-list">
                  {list
                    .map((v, i) => ({ ...v, i }))
                    .filter((v) => (v.name + v.category + v.value).includes(search))
                    .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite))
                    .map(({ i, ...v }) => (
                      <div className="row" key={i}>
                        <button
                          className="icon"
                          aria-label="收藏模板"
                          onClick={() =>
                            save(list.map((a, j) => (i === j ? { ...a, favorite: !a.favorite } : a)))
                          }
                        >
                          <Star fill={v.favorite ? 'currentColor' : 'none'} />
                        </button>
                        <button className="wk-clip" onClick={() => pick(v)}>
                          {v.name} · {v.category}
                        </button>
                        <button
                          className="icon"
                          aria-label="删除模板"
                          onClick={() => save(list.filter((_, j) => i !== j))}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ))}
                </div>
                <div className="row wrap">
                  <label className="secondary wk-browse">
                    导入模板
                    <input
                      type="file"
                      accept=".json"
                      hidden
                      onChange={async (e) => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        try {
                          if (file.size > 4e6) throw new Error()
                          const data: Entry[] = JSON.parse(await file.text())
                          if (
                            !Array.isArray(data) ||
                            data.some(
                              (v) =>
                                typeof v.name !== 'string' ||
                                typeof v.category !== 'string' ||
                                typeof v.value !== 'string',
                            )
                          )
                            throw new Error()
                          save([
                            ...list,
                            ...data.map((v) => ({
                              name: v.name,
                              category: v.category,
                              value: v.value,
                              favorite: !!v.favorite,
                              settings:
                                v.settings && !validate(v.settings, 'x', [])
                                  ? safeTemplate(v.settings)
                                  : undefined,
                            })),
                          ])
                        } catch {
                          warn('无法导入，请检查模板 JSON。')
                        }
                      }}
                    />
                  </label>
                  <button
                    className="secondary"
                    onClick={() =>
                      saveFile(
                        new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' }),
                        'templates.json',
                      )
                    }
                  >
                    导出模板
                  </button>
                </div>
              </>
            )}
            {tab === '结构化' && (
              <>
                <div className="wk-fields">
                  {labels.map((k) => (
                    <label className="inputLabel" key={k}>
                      {k}
                      <input
                        value={fields[k] || ''}
                        onChange={(e) => set({ ...fields, [k]: e.target.value })}
                      />
                    </label>
                  ))}
                </div>
                <button
                  className="secondary"
                  onClick={() =>
                    edit(
                      labels
                        .filter((k) => fields[k])
                        .map((k) => k + '　' + fields[k])
                        .join('\n'),
                    )
                  }
                >
                  组合成提示词
                </button>
              </>
            )}
            {tab === 'AI 助手' && (
              <>
                <ModelField model={model} set={setModel} />
                <Select
                  label="处理方式"
                  value={mode}
                  change={action}
                  options={Object.keys(instructions).map((k) => [k as typeof mode, k])}
                />
                <p className="muted">
                  使用 Responses API 单独计费。
                  {mode === '看图反推'
                    ? '将发送提示词与 ' + draft.images.length + ' 张本地参考图。'
                    : '仅发送提示词和画面设置。'}
                  返回后可先修改再使用。
                </p>
                {busy ? (
                  <button className="secondary" onClick={() => request.current?.abort()}>
                    停止等待
                  </button>
                ) : (
                  <button className="primary" onClick={optimize}>
                    调用 AI 助手
                  </button>
                )}
              </>
            )}
            {tab === '草稿' && (
              <>
                <label className="row">
                  <input type="checkbox" checked={auto} onChange={(e) => toggle(e.target.checked)} />
                  自动保存提示词和最近 24 个草稿
                </label>
                <p className="muted">草稿和模板以明文存放在此浏览器，独立于作品库加密。</p>
                <div className="wp-list">
                  {history.map((v, i) => (
                    <button className="wk-clip" key={i} onClick={() => edit(v)}>
                      {v}
                    </button>
                  ))}
                </div>
                <button
                  className="link danger"
                  onClick={() => {
                    toggle(false)
                    reload([])
                    writeLocal('draft', undefined)
                    writeLocal('history', undefined)
                  }}
                >
                  清除草稿并停用
                </button>
              </>
            )}
          </div>
          <div className="wk-stack">
            <label className="inputLabel">
              提示词内容
              <textarea
                rows={7}
                className="wk-textarea"
                value={text}
                onChange={(e) => edit(e.target.value)}
                placeholder="用 {变量名} 设置可替换内容"
              />
            </label>
            {keys.map((k) => (
              <label className="inputLabel" key={k}>
                {k}
                <input
                  value={Object.hasOwn(vars, k) ? vars[k] : ''}
                  onChange={(e) => setVars({ ...vars, [k]: e.target.value })}
                />
              </label>
            ))}
            {tab === '模板' && (
              <>
                <div className="wk-fields">
                  <input
                    className="wk-input"
                    placeholder="模板名称"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <input
                    className="wk-input"
                    aria-label="分类"
                    value={cat}
                    onChange={(e) => category(e.target.value)}
                  />
                </div>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={withSettings}
                    onChange={(e) => include(e.target.checked)}
                  />
                  {loaded ? '使用模板参数' : '附带当前生成设置'}
                </label>
                <small className="muted">手动保存的模板仅存于本机，不受作品库加密保护。</small>
                <button
                  className="secondary"
                  disabled={!text.trim()}
                  onClick={() => {
                    save([
                      {
                        value: text,
                        name: name || text.slice(0, 14),
                        category: cat,
                        settings: withSettings ? safeTemplate(loaded || draft.settings) : undefined,
                      },
                      ...list,
                    ])
                    filter('')
                  }}
                >
                  保存为模板
                </button>
              </>
            )}
            <button
              disabled={busy || !text.trim()}
              className="primary"
              onClick={() =>
                apply(interpolate(text, vars), withSettings && tab === '模板' ? loaded : undefined)
              }
            >
              使用这段提示词
            </button>
          </div>
        </div>
        {error && (
          <div role="alert" className="bad wk-pre">
            {error}
          </div>
        )}
      </div>
    </Modal>
  )
}
function safeTemplate(s: Settings): Settings {
  const {
    model,
    size,
    quality,
    complexity,
    background,
    output_format,
    output_compression,
    n,
    partial_images,
    frame_count,
    frame_duration_ms,
    svg_model,
    svg_effort,
    stream,
    moderation,
  } = s
  return {
    model,
    size,
    quality,
    complexity,
    background,
    output_format,
    output_compression,
    n,
    partial_images,
    frame_count,
    frame_duration_ms,
    svg_model,
    svg_effort,
    stream,
    moderation,
  }
}
