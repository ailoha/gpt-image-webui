import { estimate, type Settings, type ApiMeta } from './api.ts'
import { galleryDatabase } from './storage.ts'

export const local = (id: string) => galleryDatabase + ':work:' + id
export function parseLocal<T>(id: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(local(id)) || 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function writeLocal(id: string, value: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(local(id))
    else localStorage.setItem(local(id), JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function saveFile(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
export const shortModel = (model: string) => model.replace(/^gpt-image-2\.6-/, '')
export const asUsd = (n: number) => '$' + n.toFixed(5).replace(/0{1,3}$/, '')
export const day = (t = Date.now()) => {
  const d = new Date(t)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export function recentDays(now = Date.now()) {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now)
    d.setDate(d.getDate() - 6 + i)
    return day(d.getTime())
  })
}

export type RecordRow = {
  id: string
  time: number
  kind: '生成' | '编辑' | '对话' | '提示词'
  model: string
  size: string
  quality: string
  format: string
  duration: number
  status: '完成' | '部分成功' | '失败' | '已停止' | '已提交'
  count: number
  cost?: number
  estimated?: boolean
  partial?: boolean
  input?: number
  output?: number
  text?: number
  images?: number
  svg?: number
  main?: number
  request?: string
  error?: string
}
export function metering(meta: ApiMeta) {
  return {
    request: meta.requestId,
    input: meta.usage?.input_tokens,
    output: meta.usage?.output_tokens,
    text: meta.usage?.input_tokens_details?.text_tokens,
    images: meta.usage?.input_tokens_details?.image_tokens,
    svg: meta.svg_usage?.total_tokens,
    main: meta.mainUsage?.total_tokens,
  }
}
// Each submission gets its own key. Completing it updates that key, even for a ten-image response.
export function readLedger() {
  const rows: RecordRow[] = []
  try {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(local('request/'))) continue
      try {
        const row = JSON.parse(localStorage.getItem(k) || 'null')
        if (row?.id && typeof row.time === 'number' && typeof row.model === 'string') rows.push(row)
      } catch {
        /* One invalid record must not hide the rest. */
      }
    }
  } catch {
    /* storage disabled */
  }
  return rows.sort((a, b) => b.time - a.time)
}
export function totals(rows: RecordRow[]) {
  let cost = 0,
    images = 0,
    unpriced = 0,
    input = 0,
    output = 0,
    other = 0,
    success = 0,
    duration = 0
  for (const r of rows) {
    cost += r.cost || 0
    images += r.count
    input += r.input || 0
    output += r.output || 0
    other += (r.svg || 0) + (r.main || 0)
    if (r.cost == null || r.partial) unpriced++
    if (r.status === '完成' || r.status === '部分成功') {
      duration += r.duration
      success++
    }
  }
  return { cost, images, unpriced, input, output, other, success, duration }
}
export const defaultLimits = {
  amount: 0,
  from: '',
  expires: '',
  daily: 0,
  monthly: 0,
  confirm: 0,
  thresholds: [50, 80, 90],
}
export type Limits = typeof defaultLimits
export function periods(rows: RecordRow[], limits: Limits, now = Date.now()) {
  const days = recentDays(now),
    today = days[6]
  const filter = (d: string) => rows.filter((r) => day(r.time).startsWith(d))
  return {
    today: totals(filter(today)),
    week: totals(rows.filter((r) => days.includes(day(r.time)))),
    month: totals(filter(today.slice(0, 7))),
    all: totals(rows),
    cycle: totals(
      rows.filter(
        (r) =>
          (!limits.from || day(r.time) >= limits.from) &&
          (!limits.expires || day(r.time) <= limits.expires),
      ),
    ),
    days,
  }
}
export function forecast(settings: Settings[]) {
  const prices = settings.map(estimate)
  return {
    subtotal: prices.reduce<number>((a, b) => a + (b || 0), 0),
    unknown: prices.filter((p) => p === null).length,
  }
}
export function checkLimits(
  limits: Limits,
  rows: RecordRow[],
  amount: number,
  unknown: number,
  now = Date.now(),
) {
  const p = periods(rows, limits, now)
  const warnings: string[] = []
  for (const [label, max, spent] of [
    ['每日', limits.daily, p.today.cost],
    ['每月', limits.monthly, p.month.cost],
  ] as const) {
    if (max > 0 && (spent >= max || spent + amount > max + 1e-9))
      return { blocked: label + '本地预算已达上限或不足，请减少任务或调整预算。', warnings }
  }
  if (limits.confirm > 0 && amount >= limits.confirm) warnings.push('本次预计输出费达到单次提醒金额')
  if (unknown && [limits.confirm, limits.daily, limits.monthly, limits.amount].some((v) => v > 0))
    warnings.push(unknown + ' 项费用无法完整预估，可能超过预算')
  if (limits.amount > 0) {
    const percent = ((p.cycle.cost + amount) / limits.amount) * 100
    if (percent >= 100) warnings.push('预计本期赠额用尽，可能继续消耗已购余额')
    else if (limits.thresholds.some((n) => percent >= n))
      warnings.push('预计已用本期赠额 ' + percent.toFixed(1) + '%')
  }
  if (limits.expires) {
    const end = new Date(limits.expires + 'T23:59:59').getTime()
    if (end < now) warnings.push('设置的额度到期日已过')
    else if (end - now <= 3 * 86400000) warnings.push('本期额度即将到期')
  }
  return { blocked: '', warnings }
}
export function toCsv(rows: RecordRow[]) {
  const fields = Object.keys(Object.assign({}, ...rows))
  const quote = (v: unknown) => {
    const s = String(v ?? '')
    return '"' + (/^\s*[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"'
  }
  return (
    '\ufeff' +
    [
      fields.join(','),
      ...rows.map((r) =>
        fields
          .map((k) => quote(k === 'time' ? new Date(r.time).toISOString() : r[k as keyof RecordRow]))
          .join(','),
      ),
    ].join('\r\n')
  )
}
// RFC 4180 first prompt column (including quoted commas, quotes and newlines).
export function readPrompts(input: string, ext: string) {
  const raw = input.replace(/^\uFEFF/, '').trim()
  if (ext === 'json') {
    const rows: unknown = JSON.parse(raw)
    if (!Array.isArray(rows)) throw new Error()
    return rows
      .map((r) => (typeof r === 'string' ? r : r?.prompt))
      .map((p) => {
        if (typeof p !== 'string') throw new Error()
        return p.trim()
      })
      .filter(Boolean)
  }
  if (ext !== 'csv')
    return raw
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean)
  const rows: string[][] = []
  let row: string[] = [],
    field = '',
    quoted = false
  for (let i = 0; i <= raw.length; i++) {
    const c = raw[i] ?? '\n'
    if (c === '"') {
      if (quoted && raw[i + 1] === '"') {
        field += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(field.trim())
      field = ''
      if (c === '\n') {
        rows.push(row)
        row = []
      }
    } else field += c
  }
  if (quoted) throw new Error()
  const col = rows[0].findIndex((f) => /^(prompt|提示词)$/i.test(f))
  if (col >= 0) rows.shift()
  return rows.map((r) => r[Math.max(0, col)]).filter(Boolean)
}
export function interpolate(source: string, vars: Record<string, string>) {
  return source.replace(/\{([^{}\n]{1,50})\}/g, (token, name) =>
    Object.hasOwn(vars, name) && vars[name] ? vars[name] : token,
  )
}
export function combinations<T extends { settings: Settings }>(
  base: T,
  axes: Partial<Record<keyof Settings, string[]>>,
) {
  return Object.entries(axes).reduce(
    (tasks, [key, values]) =>
      values.length
        ? tasks.flatMap((d) => values.map((v) => ({ ...d, settings: { ...d.settings, [key]: v } })))
        : tasks,
    [base],
  )
}
export async function scopeId(key: string, org?: string, project?: string) {
  const data = new TextEncoder().encode([key, org, project].join('\n'))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)).slice(0, 16), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
}
