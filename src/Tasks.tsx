import { useState } from 'react'
import { ArrowDown, ArrowUp, Pause, Play, Trash2 } from 'lucide-react'
import { Modal, Picture, Select } from './ui'
import { pending, quoted, type JobState, type Job } from './useJobs'
import { asUsd, forecast, readPrompts, saveFile, shortModel, combinations } from './workflow'
import type { Draft } from './Composer'
import { parkJobs, restoreJobs, dropJobs } from './gallery'
import { zipFiles } from './album'
import { fullArtwork, type Artwork } from './studio'
const axes = {
  model: ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'],
  quality: ['low', 'medium', 'high', 'xhigh', 'max'],
  complexity: ['low', 'medium', 'high'],
  size: ['1024x1024', '2048x2048', '2880x2880', '1536x864', '3840x2160', '2160x3840'],
  background: ['auto', 'opaque', 'transparent'],
}
type Axis = keyof typeof axes
export function Series({
  draft,
  submit,
  close,
}: {
  draft: Draft
  submit: (v: Draft[]) => Promise<boolean>
  close: () => void
}) {
  const [tab, setTab] = useState('多条提示词')
  const [format, setFormat] = useState('txt')
  const [raw, setRaw] = useState(draft.prompt)
  const [selected, setSelected] = useState<Partial<Record<Axis, string[]>>>({})
  const [error, setError] = useState('')
  let list: Draft[] = [],
    problem = ''
  try {
    if (tab === '多条提示词') list = readPrompts(raw, format).map((prompt) => ({ ...draft, prompt }))
    else list = combinations(draft, selected)
  } catch {
    problem = '未能识别文件内容，请检查 CSV 或 JSON 格式。'
  }
  if (list.length > 100) problem = '单次最多加入 100 个任务，请缩小组合范围。'
  if (!list.length && !problem) problem = '请输入提示词'
  const price = problem ? undefined : forecast(list.map((d) => d.settings))
  return (
    <Modal title="批量创作" onClose={close}>
      <div className="wk-stack">
        <div className="wk-tabs">
          {['多条提示词', '参数对比'].map((t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        {tab === '多条提示词' ? (
          <>
            <textarea
              className="wk-textarea"
              aria-label="批量提示词"
              rows={6}
              value={raw}
              placeholder="每行一条提示词"
              onChange={(e) => setRaw(e.target.value)}
            />
            <div className="row wrap">
              <label className="secondary wk-browse">
                导入文件
                <input
                  type="file"
                  hidden
                  accept=".txt,.csv,.json"
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    if (!f) return
                    if (f.size > 4e6) return setError('请导入小于 4 MB 的提示词文件')
                    try {
                      setRaw(await f.text())
                      setFormat(f.name.split('.').pop()?.toLowerCase() || 'txt')
                      setError('')
                    } catch {
                      setError('读取失败')
                    }
                  }}
                />
              </label>
              <Select
                label="解析方式"
                value={format}
                change={setFormat}
                options={[
                  ['txt', '逐行'],
                  ['csv', 'CSV'],
                  ['json', 'JSON'],
                ]}
              />
            </div>
            <small className="muted">
              支持 TXT、CSV 的 prompt 列或第一列、JSON 字符串数组或带 prompt 的对象数组。
            </small>
          </>
        ) : (
          <>
            <p className="muted">使用当前提示词和参考图。勾选多个值生成所有组合，未选项沿用创作台设置。</p>
            {Object.entries(axes).map(([key, values], i) => {
              const k = key as Axis,
                chosen = selected[k] || []
              return (
                <div key={k} className="wk-stack smallgap">
                  <b>{['模型', '画质', '复杂度', '分辨率', '背景'][i]}</b>
                  <div className="wk-tags">
                    {values.map((v) => (
                      <button
                        key={v}
                        aria-pressed={chosen.includes(v)}
                        onClick={() =>
                          setSelected({
                            ...selected,
                            [k]: chosen.includes(v) ? chosen.filter((w) => w !== v) : [...chosen, v],
                          })
                        }
                      >
                        {shortModel(v)}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </>
        )}
        <p className="muted">逐项直连 OpenAI，按标准价格计费。请保持页面打开，提交前会再次确认。</p>
        {price && (
          <b>
            {list.length} 个任务 · {list.length * draft.settings.n} 张 · 预计输出 {asUsd(price.subtotal)}
            {price.unknown ? ' + 待定费用' : ''}
          </b>
        )}
        {(problem || error) && <p className="bad">{problem || error}</p>}
        <button
          className="primary"
          disabled={!!problem}
          onClick={async () => {
            if (!(await submit(list))) setError('未提交，请检查提示词、参数、密钥或预算。')
          }}
        >
          确认并加入队列
        </button>
      </div>
    </Modal>
  )
}
export function previewFile(blob: Blob) {
  saveFile(blob, 'preview.' + blob.type.split('/')[1])
}
export function Tasks({
  q,
  items,
  close,
  open,
  retry,
}: {
  q: JobState
  items: Artwork[]
  close: () => void
  open: (id: string) => void
  retry: (j: Job) => void
}) {
  const [error, setError] = useState('')
  const [packing, setPacking] = useState(false)
  const [storing, setStoring] = useState(false)
  const [note, setNote] = useState('')
  async function transfer(mode: 'park' | 'restore' | 'delete') {
    setError('')
    setNote('')
    if (mode === 'delete' && !confirm('删除本机暂存的等待任务？')) return
    if (
      mode === 'park' &&
      !confirm('暂存将包含等待任务的提示词、图片、编辑状态和对话内容，沿用本机作品库加密设置。继续？')
    )
      return
    setStoring(true)
    try {
      if (mode === 'park') {
        await parkJobs(waiting)
        q.setJobs((list) => list.filter((j) => !waiting.some((w) => w.id === j.id)))
        setNote('已暂存 ' + waiting.length + ' 项，可以关闭页面。')
      } else if (mode === 'restore') {
        const scope = await q.scope()
        if (!q.isCurrent()) return
        q.setPaused(true)
        const parked = await restoreJobs(scope, q.isCurrent)
        if (!q.isCurrent()) return
        q.setJobs((list) => [...list, ...parked])
        setNote('已恢复到暂停队列，请检查费用后点击继续。')
      } else {
        await dropJobs()
        setNote('已删除暂存。')
      }
    } catch (e) {
      setError((e as Error).message || '暂存操作失败，请检查浏览器权限和剩余空间。')
    } finally {
      setStoring(false)
    }
  }
  const jobs = q.jobs
  const todo = jobs.filter(pending)
  const waiting = jobs.filter((j) => j.state === '等待')
  const price = forecast(todo.map((j) => j.draft.settings))
  function move(id: string, delta: number) {
    q.setJobs((prev) => {
      const a = prev.slice(),
        i = a.findIndex((j) => j.id === id)
      if (i < 0 || a[i].state !== '等待') return prev
      let b = i + delta
      while (a[b] && a[b].state !== '等待') b += delta
      if (a[b]) [a[b], a[i]] = [a[i], a[b]]
      return a
    })
  }
  const matches = jobs
    .flatMap((j) => j.results || [])
    .map((id) => items.find((a) => a.id === id))
    .filter((a): a is Artwork => !!a)
  async function zip() {
    setPacking(true)
    try {
      const entries = []
      for (const [i, a] of matches.entries()) {
        const whole = await fullArtwork(a)
        entries.push({
          name:
            [String(i + 1).padStart(3, '0'), shortModel(a.settings.model), a.settings.quality].join('-') +
            '.' +
            a.settings.output_format,
          blob: whole.blob,
        })
      }
      saveFile(await zipFiles(entries), 'images.zip')
    } catch {
      setError('打包失败，请确认作品存在且已解锁，或分批下载。')
    } finally {
      setPacking(false)
    }
  }
  return (
    <Modal
      title="任务队列"
      onClose={() => {
        if (!storing) close()
      }}
      wide
    >
      {storing && <p role="status">正在读写本机队列，请保持页面打开…</p>}
      <div className="wk-stack" inert={storing}>
        <div className="row between wrap">
          <div className="row wrap">
            <button className="secondary" disabled={storing} onClick={() => q.setPaused(!q.paused)}>
              {q.paused ? <Play /> : <Pause />}
              {q.paused ? '继续队列' : '暂停队列'}
            </button>
            <Select
              label="并发数"
              value={q.limit}
              options={[1, 2, 3, 4].map((n) => [n, String(n)])}
              change={q.concurrency}
            />
            {matches.length > 0 && (
              <button className="secondary" disabled={packing} onClick={zip}>
                {packing ? '打包中…' : '打包下载'}
              </button>
            )}
          </div>
          <button className="link muted" onClick={() => q.setJobs((l) => l.filter(pending))}>
            清理已结束任务
          </button>
        </div>
        <p className="muted">
          {todo.length} 个未结束 · 预计输出费 {asUsd(price.subtotal)}
          {price.unknown ? ' + 待定费用' : ''}
          。暂停不影响已提交的请求，停止等待后仍可能计费。未暂存的队列与预览仅在本页保留。
        </p>
        <details className="wk-record">
          <summary>暂存与恢复</summary>
          <div className="wk-stack">
            <small className="muted">
              先暂停队列，再将等待任务移到本机作品库存储。切回原密钥并解锁作品库后可恢复到本页，恢复时不会发送请求。暂存内容不随作品备份导出。
            </small>
            <div className="row wrap">
              <button
                className="secondary"
                disabled={
                  storing || !q.paused || !waiting.length || !!jobs.find((j) => j.state === '执行中')
                }
                onClick={() => transfer('park')}
              >
                暂存等待任务
              </button>
              <button
                className="secondary"
                disabled={storing || !!todo.length}
                onClick={() => transfer('restore')}
              >
                恢复到空队列
              </button>
              <button className="link danger" disabled={storing} onClick={() => transfer('delete')}>
                删除暂存
              </button>
            </div>
            {note && <p role="status">{note}</p>}
          </div>
        </details>
        {error && <span className="bad">{error}</span>}
        {q.paused && q.failure && <div className="bad wk-pre">{q.failure.split('\n')[0]}</div>}
        {!jobs.length && <p>还没有任务。生成时可继续填写下一条提示词。</p>}
        {[...todo, ...jobs.filter((j) => !pending(j)).reverse()].map((j) => {
          const s = j.draft.settings,
            ix = waiting.indexOf(j),
            cost = quoted(j.draft)
          return (
            <div key={j.id} className="wk-record">
              <div className="row between wrap">
                <b>
                  {j.state} · {shortModel(s.model)} / {s.quality} / {s.size} × {s.n}{' '}
                  {cost != null ? ' · 预计输出 ' + asUsd(cost) : ''}
                </b>
                <div className="row">
                  {ix >= 0 && (
                    <>
                      <button
                        className="icon"
                        aria-label="上移"
                        disabled={!ix}
                        onClick={() => move(j.id, -1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        className="icon"
                        aria-label="下移"
                        disabled={ix === waiting.length - 1}
                        onClick={() => move(j.id, 1)}
                      >
                        <ArrowDown />
                      </button>
                    </>
                  )}
                  {j.state === '失败' || j.state === '已停止' ? (
                    <button className="secondary" onClick={() => retry(j)}>
                      重试
                    </button>
                  ) : null}
                  {j.state === '执行中' ? (
                    <button className="link danger" onClick={() => q.stop(j.id)}>
                      停止等待
                    </button>
                  ) : (
                    <button className="icon" aria-label="移除任务" onClick={() => q.stop(j.id)}>
                      <Trash2 />
                    </button>
                  )}
                </div>
              </div>
              <p className="wk-clip">{j.draft.prompt}</p>
              {j.error && <p className="bad wk-pre">{j.error}</p>}
              {j.preview && (
                <button className="link" onClick={() => previewFile(j.preview!)}>
                  下载中间预览 {(j.previewIndex ?? 0) + 1}
                </button>
              )}
              {j.results?.map((id) => {
                const a = items.find((v) => v.id === id)
                return (
                  a && (
                    <button key={id} className="wk-result" onClick={() => open(id)}>
                      <Picture src={a.thumb || a.blob} alt="查看结果" />
                    </button>
                  )
                )
              })}
              {j.started && j.end && (
                <small className="muted">耗时 {((j.end - j.started) / 1000).toFixed(1)} 秒</small>
              )}
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
