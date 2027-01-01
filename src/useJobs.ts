import {
  acknowledge,
  Collected,
  makeTicket,
  restoreBackground,
  submitBackground,
  type Progress,
} from './background'
import { dropTicket, readTickets, readTicket, type Ticket } from './gallery'
import { tr } from './i18n.ts'
import { useState, useRef, useEffect } from 'react'
import { generate, validate, estimate, type Result, type ApiMeta } from './api'
import { chatImage, type ChatTurn } from './assistant'
import { buildPrompt, type Draft } from './Composer'
import {
  parseLocal,
  writeLocal,
  readLedger,
  forecast,
  checkLimits,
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
  background?: boolean
  restored?: boolean
  edited?: boolean
  remote?: Progress
  resumable?: boolean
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
    x.message || tr('请求失败'),
    x.status && 'HTTP ' + x.status,
    x.code,
    x.param && tr('参数 ') + x.param,
    x.stage && tr('审核阶段 ') + x.stage,
    x.requestId && tr('请求编号 ') + x.requestId,
    x.clientId && tr('本地编号 ') + x.clientId,
  ]
    .filter(Boolean)
    .join('\n')
}
export type Completed = (job: Job, data: Result, ticket?: Ticket) => Promise<string[]>
export const pending = (job: Job) => job.state === '执行中' || job.state === '等待'
export const quoted = (draft: Draft) => estimate(draft.settings) ?? undefined
export function useJobs(
  scope: string,
  completed: Completed,
  notify: (v: string) => void,
  publicSite: boolean,
  available: boolean,
  background: boolean,
  keep: boolean,
  refreshGallery: () => Promise<void>,
) {
  const [jobs, setJobs] = useState<Job[]>([])
  const [paused, pause] = useState(false)
  const [limit, concurrency] = useState(1)
  const [failure, fail] = useState('')
  const [limits, updateLimits] = useState<Limits>(() => ({ ...defaultLimits, ...parseLocal('limits', {}) }))
  const [rows, setRows] = useState(readLedger)
  const completeRef = useRef(completed)
  completeRef.current = completed
  const active = useRef(new Map<string, AbortController>())
  const stalled = useRef(false)
  const lock = useRef(false)
  const lastClick = useRef<{ draft: Draft; at: number; id: string } | undefined>(undefined)
  const revision = useRef(0)
  const live = useRef(jobs)
  live.current = jobs
  function amend(id: string, patch: Partial<Job>) {
    setJobs((list) => list.map((j) => (j.id === id ? { ...j, ...patch } : j)))
  }
  function record(r: RecordRow) {
    if (!writeLocal('request/' + r.id, r)) notify(tr('用量仅在本页保留，请检查本地空间'))
    setRows((prev) => [r, ...prev.filter((v) => v.id !== r.id)])
  }
  function saveLimits(v: Limits) {
    if (!writeLocal('limits', v)) notify(tr('预算仅在本页生效'))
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
    if (lastClick.current?.id === id) lastClick.current = undefined
    const c = active.current.get(id)
    if (c) c.abort()
    else setJobs((j) => j.filter((t) => t.id !== id))
  }
  function reset() {
    lastClick.current = undefined
    revision.current++
    for (const c of active.current.values()) c.abort()
    active.current.clear()
    setJobs([])
    setPaused(false)
    fail('')
  }
  async function enqueue(drafts: Draft[], parentId?: string, conversation?: Conversation, review = false) {
    if (lock.current || !drafts.length || !scope) return false
    const candidate = !review && drafts.length === 1 ? drafts[0] : undefined
    if (candidate && candidate === lastClick.current?.draft && Date.now() - lastClick.current.at < 1500)
      return false
    if (background)
      drafts = drafts.map((d) => ({ ...d, settings: { ...d.settings, stream: false, partial_images: 0 } }))
    const problem = drafts
      .map((d) => validate(d.settings, buildPrompt(d), d.references ?? d.images, d.markup, d.mask))
      .find(Boolean)
    if (problem) {
      notify(problem)
      return false
    }
    if (conversation && jobs.some((j) => j.conversation && pending(j))) {
      notify(tr('请等待当前对话完成'))
      return false
    }
    lock.current = true
    try {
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
      // A queue can intentionally contain variants of the same prompt. Ask
      // before charging for an extra click while the earlier job is pending.
      if (
        candidate &&
        live.current.some(
          (j) =>
            (pending(j) || j.resumable) &&
            j.draft.prompt.trim() === candidate.prompt.trim() &&
            j.draft.settings.model === candidate.settings.model &&
            j.draft.settings.size === candidate.settings.size &&
            j.draft.settings.quality === candidate.settings.quality,
        )
      )
        warnings.push(tr('相同提示词已有任务。再次提交会单独计费，可在任务队列查看原任务。'))
      if (review || warnings.length) {
        const message = [
          drafts.length +
            tr(' 次请求，共 ') +
            drafts.reduce((n, d) => n + d.settings.n, 0) +
            tr(' 张，已知预计输出费 ') +
            asUsd(subtotal) +
            '。',
          unknown ? unknown + tr(' 项输出费用待定。') : '',
          tr('输入及主模型另计。'),
          ...warnings,
          tr('确认提交？'),
        ]
          .filter(Boolean)
          .join('\n')
        if (!window.confirm(message)) return false
      }
      const next = drafts.map((d) => ({
        id: crypto.randomUUID(),
        draft: d,
        background,
        state: '等待' as const,
        parentId,
        scope,
        conversation,
      }))
      if (candidate) lastClick.current = { id: next[0].id, draft: candidate, at: Date.now() }
      fail('')
      setJobs((list) => [...list, ...next])
      return true
    } finally {
      lock.current = false
    }
  }
  async function run(job: Job, recovery?: Ticket) {
    if (active.current.has(job.id)) return
    const { id, draft: d, conversation } = job,
      s = d.settings
    const controller = new AbortController(),
      started = recovery?.started ?? Date.now(),
      version = revision.current
    active.current.set(id, controller)
    const update = (remote: Progress) => amend(id, { remote })
    const ticket = recovery ?? (job.background ? makeTicket(job, started, keep) : undefined)
    const init = {
      ...job,
      state: '执行中' as const,
      started,
      remote: (recovery ? 'checking' : ticket ? 'sending' : undefined) as Progress | undefined,
      resumable: false,
      error: undefined,
    }
    setJobs((list) =>
      list.some((j) => j.id === id) ? list.map((j) => (j.id === id ? init : j)) : [...list, init],
    )
    const row: RecordRow = {
      id,
      time: started,
      kind: conversation
        ? '对话'
        : job.edited || d.images.length || d.references?.length || d.previous_request_id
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
    let submitted = !!recovery,
      received = false
    try {
      if (job.scope !== scope) throw new Error(tr('当前项目已更改，已停止提交。'))
      controller.signal.throwIfAborted()
      const options = {
        ...d,
        publicSite,
        privateUploads: available,
        backgroundSend: ticket
          ? (op: string, body: string | FormData, headers: Headers, receipts: string[]) =>
              submitBackground(ticket, controller.signal, update, op, body, headers, receipts)
          : undefined,
        onSubmit: () => {
          record(row)
          submitted = true
        },
        clientId: id,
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
      const result = recovery
        ? await restoreBackground(recovery, controller.signal, update)
        : conversation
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
      const results = await completeRef.current({ ...job, started }, result, ticket)
      if (revision.current !== version) return
      amend(id, {
        state: '已完成',
        results,
        end: Date.now(),
        preview: undefined,
        conversation: conversation ? { ...conversation, history: [] } : undefined,
      })
    } catch (e) {
      if (revision.current !== version) return
      if (e instanceof Collected) {
        await refreshGallery().catch(() => {})
        amend(id, { state: '已完成', end: Date.now() })
        notify(e.message)
        return
      }
      const aborted = controller.signal.aborted
      const resumable = !!ticket && !!(await readTicket(id).catch(() => true))
      if (revision.current !== version) return
      const error = aborted
        ? resumable
          ? tr('已停止等待。后台任务仍可能计费，可在队列中查询原任务。')
          : !submitted
            ? tr('请求已取消，尚未提交生图。')
            : tr('已停止等待。OpenAI 可能仍会完成请求并计费。')
        : describeError(e)
      const ex = e as { status?: number; code?: string; requestId?: string }
      if (submitted && !received && !resumable)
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
      amend(id, { state: aborted ? '已停止' : '失败', error, resumable, end: Date.now() })
      fail(error)
    } finally {
      if (lastClick.current?.id === id) lastClick.current = undefined
      active.current.delete(id)
    }
  }
  async function recover(id?: string) {
    if (!available) return
    if (id) fail('')
    const version = revision.current
    try {
      const tickets = await readTickets()
      for (const ticket of tickets) {
        if (version !== revision.current) return
        if ((id && ticket.id !== id) || active.current.has(ticket.id)) continue
        if (Date.now() - ticket.started > 25 * 3600000) {
          await dropTicket(ticket.id)
          if (ticket.scope === scope && !ticket.saved) notify(tr('后台任务已过期，临时结果已不可用。'))
          continue
        }
        if (ticket.scope !== scope) continue
        if (ticket.saved) {
          void acknowledge(ticket)
          continue
        }
        if (ticket.job) void run(ticket.job, ticket)
      }
    } catch {
      if (version === revision.current) fail(tr('请解锁作品库并允许本机存储，以恢复后台任务。'))
    }
  }
  const latestRecover = useRef(recover)
  latestRecover.current = recover
  useEffect(() => {
    if (!available) return
    const restore = () => {
      fail('')
      void latestRecover.current()
    }
    restore()
    window.addEventListener('gallery-unlocked', restore)
    return () => window.removeEventListener('gallery-unlocked', restore)
  }, [scope, available])
  useEffect(() => {
    if (stalled.current || paused || !scope) return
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
      void run(job.background && !available ? { ...job, background: false } : job)
    }
  }, [jobs, limit, paused, scope, limits, rows])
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
  useEffect(
    () => () => {
      revision.current++
      stalled.current = true
      for (const c of active.current.values()) c.abort()
      active.current.clear()
    },
    [],
  )
  const session = revision.current
  return {
    isCurrent: () => session === revision.current,
    scope,
    jobs,
    recover,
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
