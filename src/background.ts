import { tr } from './i18n'
import { apiError, identifier, imageResult, RequestError, type Result } from './api'
import { chatResult } from './assistant'
import { deleteGallery, dropTicket, galleryOptions, saveTicket, type Ticket } from './gallery'
import { prefs, type Artwork } from './studio'
import { webHeaders, writeOptions } from './transport'
import type { Job } from './useJobs'

export type Progress = 'sending' | 'checking' | 'accepted' | 'receiving'
type Update = (state: Progress) => void
export class Collected extends RequestError {}

export function makeTicket(job: Job, started: number, keep: boolean): Ticket {
  const { draft: d, conversation } = job
  const refs = keep && prefs.get(galleryOptions.references) === 'on'
  // Strict masks need the original pixels for local composition after a reload.
  // Never persist conversation history, continuation credentials or safety IDs.
  return {
    id: job.id,
    scope: job.scope,
    started,
    secret: Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join(''),
    job: {
      id: job.id,
      scope: job.scope,
      started,
      state: '执行中',
      background: true,
      restored: true,
      parentId: job.parentId,
      edited: !!(d.images.length || d.references?.length || d.previous_request_id),
      conversation: conversation && { ...conversation, history: [] },
      draft: {
        settings: { ...d.settings, safety_identifier: '' },
        prompt: keep ? d.prompt : '',
        images: refs ? d.images : d.strictMask ? d.images.slice(0, 1) : [],
        ...(refs && { references: d.references, roles: d.roles, markup: d.markup, mask: d.mask }),
        ...(d.strictMask && { strictMask: true, mask: d.mask }),
      },
    },
  }
}

function headersFor(t: Ticket, headers = new Headers(webHeaders)) {
  headers.set('X-Client-Request-Id', t.id)
  headers.set('X-Image-Ticket', t.secret)
  return headers
}
function timed(signal: AbortSignal, ms: number) {
  // Older mobile browsers support aborting fetch but have no AbortSignal.any.
  return typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : signal
}
function query(t: Ticket, op: 'ack' | 'status' | 'result', signal: AbortSignal) {
  return fetch('/api/jobs?op=' + op, {
    ...writeOptions,
    headers: headersFor(t),
    signal: timed(signal, op === 'result' ? 120000 : 18000),
  })
}
function pause(signal: AbortSignal, ms: number) {
  signal.throwIfAborted()
  return new Promise<void>((resolve) => {
    const wake = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', wake)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
      window.removeEventListener('pageshow', wake)
      resolve()
    }
    const timer = window.setTimeout(wake, ms)
    signal.addEventListener('abort', wake, { once: true })
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    window.addEventListener('pageshow', wake)
  })
}

export async function acknowledge(t: Ticket) {
  try {
    const res = await query(t, 'ack', new AbortController().signal)
    if (res.status === 404 || (res.ok && ['saved', 'expired'].includes((await res.json()).state))) {
      await dropTicket(t.id)
      return true
    }
  } catch {
    /* The committed receipt survives, so the next visit retries cleanup only. */
  }
  return false
}
export const isTemporaryResult = (a: Artwork) => !!a.batchId && a.id.startsWith(a.batchId + '-')
export async function removeWorks(items: Artwork[], unsaved: string[]) {
  const local = items.filter((a) => !unsaved.includes(a.id)).map((a) => a.id)
  const temporary = items.filter((a) => unsaved.includes(a.id) && isTemporaryResult(a))
  if (!local.length && !temporary.length) return
  const receipts = await deleteGallery(local, temporary)
  for (const t of receipts) void acknowledge(t)
}

async function terminal(t: Ticket, error: RequestError): Promise<never> {
  await dropTicket(t.id).catch(() => {})
  throw error
}

async function waitForResult(
  t: Ticket,
  signal: AbortSignal,
  update: Update,
  submitted = false,
): Promise<Response> {
  let missing = 0,
    unavailable = 0,
    accepted = submitted,
    delay = 0
  if (submitted) {
    update('accepted')
    delay = 2000
  }
  for (;;) {
    if (delay) await pause(signal, delay)
    signal.throwIfAborted()
    if (Date.now() - t.started > 25 * 3600000)
      return terminal(t, new RequestError(tr('后台任务已过期，临时结果已不可用。')))
    if (navigator.onLine === false || document.visibilityState === 'hidden') {
      delay = 15000
      continue
    }
    delay = Math.min(12000, Math.max(2500, delay * 1.4))
    try {
      const response = await query(t, 'status', signal)
      if (response.status === 401) {
        window.dispatchEvent(new Event('session-expired'))
        throw new RequestError(tr('登录已过期，请重新登录。'))
      }
      if (response.status === 404 && ++missing >= 5 && Date.now() - t.started > 75000)
        return terminal(
          t,
          new RequestError(tr('未找到原任务，可能已过期。请先检查作品库和用量，未自动重新生成。')),
        )
      if (!response.ok) {
        if (response.status !== 404 && ++unavailable >= 7)
          throw new RequestError(tr('暂时无法读取后台任务。请检查站点配置或稍后查询原任务，无需重新生成。'))
        if (!accepted) update('checking')
        continue
      }
      missing = unavailable = 0
      const info = await response.json()
      accepted = true
      if (info.state === 'saved') return terminal(t, new Collected(tr('已在其他页面保存到作品库。')))
      if (info.state === 'expired')
        return terminal(t, new RequestError(tr('后台任务已过期，临时结果已不可用。')))
      if (info.state === 'unstarted')
        return terminal(t, new RequestError(tr('后台任务未能启动，未发出生图请求。')))
      if (info.state === 'unknown')
        return terminal(
          t,
          new RequestError(tr('生成结果无法确认，可能已计费。为避免重复扣费，未自动重试。请先核对用量。')),
        )
      if (info.state === 'failed') {
        const error = apiError(info.failure.status, info.failure.data)
        error.requestId = identifier(info.failure.requestId)
        return terminal(t, error)
      }
      if (info.state === 'done') {
        update('receiving')
        const result = await query(t, 'result', signal)
        if (!result.ok) continue
        // Read to the end here so an interrupted download only repeats a read.
        const bytes = await result.arrayBuffer()
        return new Response(bytes, { headers: result.headers })
      }
      update('accepted')
    } catch (e) {
      if (e instanceof RequestError) throw e
      signal.throwIfAborted()
      if (!accepted) update('checking')
    }
  }
}

export async function submitBackground(
  t: Ticket,
  signal: AbortSignal,
  update: Update,
  op: string,
  body: string | FormData,
  headers: Headers,
  receipts: string[],
) {
  try {
    await saveTicket(t)
  } catch {
    throw new RequestError(tr('无法保存任务凭据。请解锁作品库或检查本机空间，未提交生图请求。'))
  }
  if (signal.aborted) {
    await dropTicket(t.id).catch(() => {})
    signal.throwIfAborted()
  }
  const handedOff = receipts.splice(0)
  if (handedOff.length) headers.set('X-Image-Uploads', JSON.stringify(handedOff))
  let response: Response | undefined
  try {
    // Exactly one submission. Even a lost HTTP acknowledgement switches to reads only.
    response = await fetch('/api/jobs?op=' + op, {
      ...writeOptions,
      headers: headersFor(t, headers),
      body,
      signal: timed(signal, 60000),
    })
  } catch {
    signal.throwIfAborted()
  }
  if (response && !response.ok && response.status < 500) {
    // A definite rejection leaves cleanup to the browser. Never release on
    // a lost response: the accepted worker might still need the originals.
    receipts.push(...handedOff)
    if (response.status === 401) window.dispatchEvent(new Event('session-expired'))
    return terminal(t, apiError(response.status, await response.json().catch(() => null)))
  }
  if (!response?.ok) update('checking')
  return waitForResult(t, signal, update, response?.ok)
}

// Resuming never enters generate(), prepare(), uploads or the submission endpoint.
export async function restoreBackground(t: Ticket, signal: AbortSignal, update: Update): Promise<Result> {
  const res = await waitForResult(t, signal, update)
  const { draft, conversation } = t.job!
  const result = conversation
    ? await chatResult(res, conversation.mainModel, draft.settings)
    : await imageResult(res, draft.settings)
  result.meta.clientId = t.id
  result.meta.requestId = identifier(res.headers.get('x-request-id'))
  if (!conversation) result.meta.stored = !!(draft.settings.store && result.meta.requestId)
  return result
}
