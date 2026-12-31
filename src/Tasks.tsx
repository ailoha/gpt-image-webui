import { tr } from './i18n.ts'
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
  background,
}: {
  background: boolean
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
    problem = tr('未能识别文件内容，请检查 CSV 或 JSON 格式。')
  }
  if (list.length > 100) problem = tr('单次最多加入 100 个任务，请缩小组合范围。')
  if (!list.length && !problem) problem = tr('请输入提示词')
  const price = problem ? undefined : forecast(list.map((d) => d.settings))
  return (
    <Modal title={tr('批量创作')} onClose={close}>
      <div className="wk-stack">
        <div className="wk-tabs">
          {['多条提示词', '参数对比'].map((t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
              {tr(t)}
            </button>
          ))}
        </div>
        {tab === '多条提示词' ? (
          <>
            <textarea
              className="wk-textarea"
              aria-label={tr('批量提示词')}
              rows={6}
              value={raw}
              placeholder={tr('每行一条提示词')}
              onChange={(e) => setRaw(e.target.value)}
            />
            <div className="row wrap">
              <label className="secondary wk-browse">
                {tr('导入文件')}
                <input
                  type="file"
                  hidden
                  accept=".txt,.csv,.json"
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    if (!f) return
                    if (f.size > 4e6) return setError(tr('请导入小于 4 MB 的提示词文件'))
                    try {
                      setRaw(await f.text())
                      setFormat(f.name.split('.').pop()?.toLowerCase() || 'txt')
                      setError('')
                    } catch {
                      setError(tr('读取失败'))
                    }
                  }}
                />
              </label>
              <Select
                label={tr('解析方式')}
                value={format}
                change={setFormat}
                options={[
                  ['txt', tr('逐行')],
                  ['csv', 'CSV'],
                  ['json', 'JSON'],
                ]}
              />
            </div>
            <small className="muted">
              {tr('支持 TXT、CSV 的 prompt 列或第一列、JSON 字符串数组或带 prompt 的对象数组。')}
            </small>
          </>
        ) : (
          <>
            <p className="muted">
              {tr('使用当前提示词和参考图。勾选多个值生成所有组合，未选项沿用创作台设置。')}
            </p>
            {Object.entries(axes).map(([key, values], i) => {
              const k = key as Axis,
                chosen = selected[k] || []
              return (
                <div key={k} className="wk-stack smallgap">
                  <b>{[tr('模型'), tr('画质'), tr('复杂度'), tr('分辨率'), tr('背景')][i]}</b>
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
        <p className="muted">
          {background
            ? tr('按标准价格逐项生成。请等所有任务都显示后台已接收后再离开。')
            : tr('由站点后端逐项请求 OpenAI，按标准价格计费。请保持页面打开，提交前会再次确认。')}
        </p>
        {price && (
          <b>
            {list.length}
            {tr(' 个任务 · ')}
            {list.length * draft.settings.n}
            {tr(' 张 · 预计输出 ')}
            {asUsd(price.subtotal)}
            {price.unknown ? tr(' + 待定费用') : ''}
          </b>
        )}
        {(problem || error) && <p className="bad">{problem || error}</p>}
        <button
          className="primary"
          disabled={!!problem}
          onClick={async () => {
            if (!(await submit(list))) setError(tr('未提交，请检查提示词、参数、访问权限或预算。'))
          }}
        >
          {tr('确认并加入队列')}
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
    if (mode === 'delete' && !confirm(tr('删除本机暂存的等待任务？'))) return
    if (
      mode === 'park' &&
      !confirm(tr('暂存将包含等待任务的提示词、图片、编辑状态和对话内容，沿用本机作品库加密设置。继续？'))
    )
      return
    setStoring(true)
    try {
      if (mode === 'park') {
        await parkJobs(waiting)
        q.setJobs((list) => list.filter((j) => !waiting.some((w) => w.id === j.id)))
        setNote(tr('已暂存 ') + waiting.length + tr(' 项，可以关闭页面。'))
      } else if (mode === 'restore') {
        const scope = q.scope
        if (!q.isCurrent()) return
        q.setPaused(true)
        const parked = await restoreJobs(scope, q.isCurrent)
        if (!q.isCurrent()) return
        q.setJobs((list) => [...list, ...parked])
        setNote(tr('已恢复到暂停队列，请检查费用后点击继续。'))
      } else {
        await dropJobs()
        setNote(tr('已删除暂存。'))
      }
    } catch (e) {
      setError((e as Error).message || tr('暂存操作失败，请检查浏览器权限和剩余空间。'))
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
      setError(tr('打包失败，请确认作品存在且已解锁，或分批下载。'))
    } finally {
      setPacking(false)
    }
  }
  return (
    <Modal
      title={tr('任务队列')}
      onClose={() => {
        if (!storing) close()
      }}
      wide
    >
      {storing && <p role="status">{tr('正在读写本机队列，请保持页面打开…')}</p>}
      <div className="wk-stack" inert={storing}>
        <div className="row between wrap">
          <div className="row wrap">
            <button className="secondary" disabled={storing} onClick={() => q.setPaused(!q.paused)}>
              {q.paused ? <Play /> : <Pause />}
              {q.paused ? tr('继续队列') : tr('暂停队列')}
            </button>
            <Select
              label={tr('并发数')}
              value={q.limit}
              options={[1, 2, 3, 4].map((n) => [n, String(n)])}
              change={q.concurrency}
            />
            {matches.length > 0 && (
              <button className="secondary" disabled={packing} onClick={zip}>
                {packing ? tr('打包中…') : tr('打包下载')}
              </button>
            )}
          </div>
          <button
            className="link muted"
            onClick={() => q.setJobs((l) => l.filter((j) => pending(j) || j.resumable))}
          >
            {tr('清理已结束任务')}
          </button>
        </div>
        <p className="muted">
          {todo.length}
          {tr(' 个未结束 · 预计输出费 ')}
          {asUsd(price.subtotal)}
          {price.unknown ? tr(' + 待定费用') : ''}
          {tr('。暂停只影响等待中的任务。停止等待仍可能计费，已接收的后台任务可在返回后取回。')}
        </p>
        <details className="wk-record">
          <summary>{tr('暂存与恢复')}</summary>
          <div className="wk-stack">
            <small className="muted">
              {tr(
                '先暂停队列，再将等待任务移到本机作品库存储。登录原项目并解锁作品库后可恢复到本页，恢复时不会发送请求。暂存内容不随作品备份导出。',
              )}
            </small>
            <div className="row wrap">
              <button
                className="secondary"
                disabled={
                  storing || !q.paused || !waiting.length || !!jobs.find((j) => j.state === '执行中')
                }
                onClick={() => transfer('park')}
              >
                {tr('暂存等待任务')}
              </button>
              <button
                className="secondary"
                disabled={storing || !!todo.length}
                onClick={() => transfer('restore')}
              >
                {tr('恢复到空队列')}
              </button>
              <button className="link danger" disabled={storing} onClick={() => transfer('delete')}>
                {tr('删除暂存')}
              </button>
            </div>
            {note && <p role="status">{note}</p>}
          </div>
        </details>
        {error && <span className="bad">{error}</span>}
        {q.paused && q.failure && <div className="bad wk-pre">{q.failure.split('\n')[0]}</div>}
        {!jobs.length && <p>{tr('还没有任务。生成时可继续填写下一条提示词。')}</p>}
        {[...todo, ...jobs.filter((j) => !pending(j)).reverse()].map((j) => {
          const s = j.draft.settings,
            ix = waiting.indexOf(j),
            cost = quoted(j.draft)
          return (
            <div key={j.id} className="wk-record">
              <div className="row between wrap">
                <b>
                  {j.background && j.state === '执行中' && j.remote === 'accepted'
                    ? tr('后台生成')
                    : tr(j.state)}{' '}
                  · {shortModel(s.model)} / {s.quality} / {s.size} × {s.n}{' '}
                  {cost != null ? tr(' · 预计输出 ') + asUsd(cost) : ''}
                </b>
                <div className="row">
                  {ix >= 0 && (
                    <>
                      <button
                        className="icon"
                        aria-label={tr('上移')}
                        disabled={!ix}
                        onClick={() => move(j.id, -1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        className="icon"
                        aria-label={tr('下移')}
                        disabled={ix === waiting.length - 1}
                        onClick={() => move(j.id, 1)}
                      >
                        <ArrowDown />
                      </button>
                    </>
                  )}
                  {j.resumable ? (
                    <button className="secondary" onClick={() => void q.recover(j.id)}>
                      {tr('查询原任务')}
                    </button>
                  ) : !j.restored && (j.state === '失败' || j.state === '已停止') ? (
                    <button className="secondary" onClick={() => retry(j)}>
                      {tr('重试')}
                    </button>
                  ) : null}
                  {j.state === '执行中' ? (
                    <button className="link danger" onClick={() => q.stop(j.id)}>
                      {tr('停止等待')}
                    </button>
                  ) : (
                    <button className="icon" aria-label={tr('移除任务')} onClick={() => q.stop(j.id)}>
                      <Trash2 />
                    </button>
                  )}
                </div>
              </div>
              <p className="wk-clip">{j.draft.prompt}</p>
              {j.error && <p className="bad wk-pre">{j.error}</p>}
              {j.preview && (
                <button className="link" onClick={() => previewFile(j.preview!)}>
                  {tr('下载中间预览 ')}
                  {(j.previewIndex ?? 0) + 1}
                </button>
              )}
              {j.results?.map((id) => {
                const a = items.find((v) => v.id === id)
                return (
                  a && (
                    <button key={id} className="wk-result" onClick={() => open(id)}>
                      <Picture src={a.thumb || a.blob} alt={tr('查看结果')} />
                    </button>
                  )
                )
              })}
              {j.started && j.end && (
                <small className="muted">
                  {tr('耗时 ')}
                  {((j.end - j.started) / 1000).toFixed(1)}
                  {tr(' 秒')}
                </small>
              )}
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
