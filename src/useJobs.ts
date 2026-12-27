import { useState, useRef, useEffect } from 'react'
import { generate, validate, estimate, type Result, type ApiContext, type ApiMeta } from './api'
import { chatImage, type ChatTurn } from './assistant'
import { buildPrompt, type Draft } from './Composer'
import {
  parseLocal,
  writeLocal,
  readLedger,
  forecast,
  checkLimits,
  scopeId,
  defaultLimits,
  metering,
  local,
  asUsd,
  type RecordRow,
  type Limits,
} from './workflow'

export type Conversation = { mainModel: string; history: ChatTurn[]; action: 'auto' | 'generate' | 'edit' }
export type Job = {
  id: string
  draft: Draft
  parentId?: string
  conversation?: Conversation
  state: '等待' | '执行中' | '已完成' | '已停止' | '失败'
  scope: string
  started?: number
  end?: number
  preview?: Blob
  previewIndex?: number
  firstPreview?: number
  error?: string
  results?: string[]
}
export function describeError(e: unknown) {
  const x = e as Error & {
    stage?: string
    status?: number
    code?: string
    param?: string
    requestId?: string
    clientId?: string
  }
  return [
    x.message || '请求失败',
    x.status && 'HTTP ' + x.status,
    x.code,
    x.param && '参数 ' + x.param,
    x.stage && '审核阶段 ' + x.stage,
    x.requestId && '请求编号 ' + x.requestId,
    x.clientId && '本地编号 ' + x.clientId,
  ]
    .filter(Boolean)
    .join('\n')
}
export type Completed = (job: Job, data: Result) => Promise<string[]>
export const pending = (job: Job) => job.state === '执行中' || job.state === '等待'
export const quoted = (draft: Draft) => estimate(draft.settings) ?? undefined
export function useJobs(
  key: string,
  context: ApiContext,
  completed: Completed,
  notify: (v: string) => void,
) {
  const [jobs, setJobs] = useState<Job[]>([])
  const [paused, pause] = useState(false)
  const [limit, concurrency] = useState(1)
  const [failure, fail] = useState('')
  const [limits, updateLimits] = useState<Limits>(() => ({ ...defaultLimits, ...parseLocal('limits', {}) }))
  const [rows, setRows] = useState(readLedger)
  const active = useRef(new Map<string, AbortController>())
  const stalled = useRef(false)
  const lock = useRef(false)
  const revision = useRef(0)
  const live = useRef(jobs)
  live.current = jobs
  function amend(id: string, patch: Partial<Job>) {
    setJobs((list) => list.map((j) => (j.id === id ? { ...j, ...patch } : j)))
  }
  function record(r: RecordRow) {
    if (!writeLocal('request/' + r.id, r)) notify('用量仅在本页保留，请检查本地空间')
    setRows((prev) => [r, ...prev.filter((v) => v.id !== r.id)])
  }
  function saveLimits(v: Limits) {
    if (!writeLocal('limits', v)) notify('预算仅在本页生效')
    updateLimits(v)
  }
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (!e.key || e.key.startsWith(local('request/'))) setRows(readLedger())
      if (e.key === local('limits')) updateLimits({ ...defaultLimits, ...parseLocal('limits', {}) })
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  function wipe() {
    for (const r of rows) writeLocal('request/' + r.id, undefined)
    setRows([])
  }
  function setPaused(v: boolean) {
    stalled.current = v
    pause(v)
  }
  function stop(id: string) {
    const c = active.current.get(id)
    if (c) c.abort()
    else setJobs((j) => j.filter((t) => t.id !== id))
  }
  function reset() {
    revision.current++
    for (const c of active.current.values()) c.abort()
    active.current.clear()
    setJobs([])
    setPaused(false)
    fail('')
  }
  async function enqueue(drafts: Draft[], parentId?: string, conversation?: Conversation, review = false) {
    if (lock.current || !drafts.length || !key) return false
    const version = revision.current
    const problem = drafts
      .map((d) => validate(d.settings, buildPrompt(d), d.references ?? d.images, d.markup, d.mask))
      .find(Boolean)
    if (problem) {
      notify(problem)
      return false
    }
    if (conversation && jobs.some((j) => j.conversation && pending(j))) {
      notify('请等待当前对话完成')
      return false
    }
    lock.current = true
    try {
      const scope = await scopeId(key, context.organization, context.project)
      if (version !== revision.current) return false
      const queued = live.current.filter((j) => pending(j) && !rows.some((r) => r.id === j.id))
      const { subtotal, unknown } = forecast(drafts.map((d) => d.settings))
      const { blocked, warnings } = checkLimits(
        limits,
        rows,
        subtotal + forecast(queued.map((j) => j.draft.settings)).subtotal,
        unknown + (conversation ? 1 : 0),
      )
      if (blocked) {
        notify(blocked)
        return false
      }
      if (review || warnings.length) {
        const message = [
          drafts.length +
            ' 次请求，共 ' +
            drafts.reduce((n, d) => n + d.settings.n, 0) +
            ' 张，已知预计输出费 ' +
            asUsd(subtotal) +
            '。',
          unknown ? unknown + ' 项输出费用待定。' : '',
          '输入及主模型另计。',
          ...warnings,
          '确认提交？',
        ]
          .filter(Boolean)
          .join('\n')
        if (!window.confirm(message)) return false
      }
      const next = drafts.map((d) => ({
        id: crypto.randomUUID(),
        draft: d,
        state: '等待' as const,
        parentId,
        scope,
        conversation,
      }))
      fail('')
      setJobs((list) => [...list, ...next])
      return true
    } finally {
      lock.current = false
    }
  }
  async function run(job: Job) {
    const { id, draft: d, conversation } = job,
      s = d.settings
    const controller = new AbortController(),
      started = Date.now(),
      version = revision.current
    active.current.set(id, controller)
    amend(id, { state: '执行中', started })
    const row: RecordRow = {
      id,
      time: started,
      kind: conversation
        ? '对话'
        : d.images.length || d.references?.length || d.previous_request_id
          ? '编辑'
          : '生成',
      model: s.model,
      size: s.size,
      format: s.output_format,
      quality: s.quality,
      count: 0,
      duration: 0,
      status: '已提交',
      cost: quoted(d),
      estimated: true,
      partial: true,
    }
    let submitted = false,
      received = false
    try {
      if (job.scope !== (await scopeId(key, context.organization, context.project)))
        throw new Error('密钥或项目已切换，停止提交。')
      controller.signal.throwIfAborted()
      record(row)
      submitted = true
      const options = {
        ...d,
        ...context,
        clientId: id,
        key,
        signal: controller.signal,
        prompt: buildPrompt(d),
        onPreview: (preview: Blob, index: number) => {
          setJobs((list) =>
            list.map((j) =>
              j.id === id
                ? {
                    ...j,
                    preview,
                    previewIndex: index,
                    firstPreview: j.firstPreview ?? Date.now() - started,
                  }
                : j,
            ),
          )
        },
      }
      const result = conversation
        ? await chatImage({ ...options, ...conversation })
        : await generate(options)
      if (revision.current !== version) return
      received = true
      const m = result.meta
      record({
        ...row,
        ...metering(m),
        count: result.files.length,
        status: result.failed ? '部分成功' : '完成',
        model: m.model || s.model,
        size: m.size || s.size,
        quality: m.quality || s.quality,
        duration: Date.now() - started,
        cost: result.cost ?? m.imageCost ?? (result.files.length ? row.cost : undefined),
        estimated: result.cost == null && m.imageCost == null,
        partial: result.cost == null || !!conversation,
      })
      const results = await completed({ ...job, started }, result)
      amend(id, {
        state: '已完成',
        results,
        end: Date.now(),
        preview: undefined,
        conversation: conversation ? { ...conversation, history: [] } : undefined,
      })
    } catch (e) {
      if (revision.current !== version) return
      const aborted = controller.signal.aborted
      const error = aborted ? '已停止等待。OpenAI 可能仍会完成请求并计费。' : describeError(e)
      const ex = e as { status?: number; code?: string; requestId?: string }
      if (submitted && !received)
        record({
          ...row,
          duration: Date.now() - started,
          status: aborted ? '已停止' : '失败',
          cost: undefined,
          error: ex.code,
          request: ex.requestId,
        })
      if (
        [401, 403, 429].includes(ex.status || 0) &&
        live.current.some((j) => j.state === '等待' && j.id !== id)
      )
        setPaused(true)
      amend(id, { state: aborted ? '已停止' : '失败', error, end: Date.now() })
      fail(error)
    } finally {
      active.current.delete(id)
    }
  }
  useEffect(() => {
    if (stalled.current || paused || !key) return
    // Count newly started requests until their ledger records land on the next render.
    let reserved = jobs
      .filter((j) => active.current.has(j.id) && !rows.some((r) => r.id === j.id))
      .reduce((sum, j) => sum + (quoted(j.draft) ?? 0), 0)
    for (const job of jobs) {
      if (active.current.size >= limit) break
      if (job.state !== '等待' || active.current.has(job.id)) continue
      reserved += quoted(job.draft) ?? 0
      const { blocked } = checkLimits(limits, rows, reserved, 0)
      if (blocked) {
        setPaused(true)
        fail(blocked)
        break
      }
      void run(job)
    }
  }, [jobs, limit, paused, key, limits, rows])
  function logText(meta: ApiMeta, start: number, model: string, error = false) {
    record({
      id: meta.clientId || crypto.randomUUID(),
      kind: '提示词',
      model,
      size: '—',
      quality: '—',
      format: 'text',
      count: 0,
      time: start,
      duration: Date.now() - start,
      status: error ? '失败' : '完成',
      ...metering(meta),
    })
  }
  const session = revision.current
  return {
    isCurrent: () => session === revision.current,
    async scope() {
      if (!key) throw Error('请先配置或解锁 API Key。')
      return scopeId(key, context.organization, context.project)
    },
    jobs,
    setJobs,
    paused,
    setPaused,
    limit,
    concurrency,
    stop,
    reset,
    failure,
    fail,
    limits,
    saveLimits,
    rows,
    wipe,
    enqueue,
    logText,
  }
}
export type JobState = ReturnType<typeof useJobs>
