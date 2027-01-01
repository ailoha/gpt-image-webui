import { Fragment, useEffect, useState } from 'react'
import {
  ArrowLeft,
  ChevronDown,
  History,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { tr, language, type Language } from './i18n'
import { LanguagePicker, useLanguage } from './LanguagePicker'
import './analytics.css'

const actions = {
  visit: '打开首页',
  login: '登录成功',
  denied: '登录失败',
  blocked: '登录受限',
  logout: '退出登录',
  generate: '生成',
  edit: '编辑',
  chat: '对话创作',
  assist: 'AI 助手',
}
type Activity = {
  at: number
  action: keyof typeof actions
  method: 'password' | 'github' | 'guest'
  session?: string
  device: string
  country?: string
  region?: string
  city?: string
  network?: string
  state?: 'ok' | 'failed' | 'unknown'
  model?: string
  size?: string
  background?: boolean
  images?: number
  tokens?: number
  cost?: number
}
type Row = Activity & { calls?: number; count?: number }
type Places = Record<string, Partial<Record<Language, string>>>
type Report = { events: Activity[]; places?: Places; current: string; days: number; limit: number }
const number = (n: number) => n.toLocaleString(language())
const money = (n: number) =>
  n.toLocaleString(language(), { style: 'currency', currency: 'USD', maximumFractionDigits: 4 })
const method = (e: Activity) =>
  e.method === 'github' ? 'GitHub' : e.method === 'password' ? tr('密码登录') : tr('访客')
const device = (e: Activity) => e.device || tr('未知设备')
const date = (e: Activity) =>
  new Date(e.at).toLocaleString(language(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

// Keep one place name when a municipality is reported at two levels.
// Compare the original English name too when the UI is in another language.
function locationLabel(places: Places, locale: Language) {
  const countries = new Intl.DisplayNames([locale], { type: 'region' })
  const english = new Intl.DisplayNames(['en'], { type: 'region', style: 'short' })
  const fold = (s: string) =>
    s
      .normalize('NFD')
      .toLowerCase()
      .replace(/\p{M}/gu, '')
      .replace(/(市| shi)$/, '')
  return (e: Activity) => {
    const country = e.country && countries.of(e.country)
    const key = e.country + '-' + e.region
    const labels = places[key]
    const region = labels?.[locale] || labels?.en
    const city = places[key + '/' + e.city]?.[locale] || e.city
    const levels = [country, region]
    if (city) {
      const value = fold(city)
      const names = [country, e.country && english.of(e.country), ...Object.values(labels ?? {})]
      if (!names.some((name) => name && fold(name) === value)) levels.push(city)
    }
    return [...new Set(levels.filter(Boolean))].join(' · ')
  }
}

function List({
  rows,
  initial,
  places = {},
  current,
}: {
  rows: Row[]
  initial: number
  places?: Places
  current?: string
}) {
  const [max, more] = useState(initial)
  if (!rows.length) return <p className="an-empty">{tr('这段时间内暂无记录。')}</p>
  const locate = locationLabel(places, language())
  return (
    <>
      <ul>
        {rows.slice(0, max).map((e, i) => {
          const location = locate(e)
          const details = [
            e.model?.replace('gpt-image-2.6-', ''),
            e.size && e.size !== 'auto' && e.size,
            e.background && tr('后台运行'),
          ]
            .filter(Boolean)
            .join(' · ')
          const usage = [
            e.images ? tr('{0} 张图片', e.images) : '',
            e.tokens != null && number(e.tokens) + ' tokens',
            e.cost != null && '≈ ' + money(e.cost),
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <li key={i} className={current ? 'an-session' : ''}>
              <div>
                <strong>{current ? device(e) : tr(actions[e.action])}</strong>
                {current && current === e.session && <span className="an-badge">{tr('本次登录')}</span>}
                {!current && e.state && e.state !== 'ok' && (
                  <span className="an-badge an-warn">
                    {e.state === 'failed' ? tr('失败') : tr('结果未知')}
                  </span>
                )}
                <small>{date(e)}</small>
              </div>
              <div>
                {current ? method(e) : [method(e), device(e)].join(' · ')}
                <small className="an-location">
                  {location && <bdi className="an-place">{location}</bdi>}
                  {e.network && (
                    <bdi className="an-address" dir="ltr">
                      {e.network.split(':').map((part, index) => (
                        <Fragment key={index}>
                          {index > 0 && ':'}
                          {index > 0 && part && <wbr />}
                          {part}
                        </Fragment>
                      ))}
                    </bdi>
                  )}
                </small>
              </div>
              {(current || usage || details) && (
                <div className="an-details">
                  {current
                    ? tr('{0} 次请求 · {1} 张图片', number(e.calls ?? 0), number(e.count ?? 0))
                    : usage}
                  <small>{current ? tr(actions[e.action]) : details}</small>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {rows.length > initial && (
        <div className="an-more">
          {max < rows.length && (
            <button className="link" onClick={() => more(Math.min(rows.length, max + initial * 2))}>
              {tr('查看更多（{0}/{1}）', max, rows.length)}
              <ChevronDown />
            </button>
          )}
          {max > initial && (
            <button className="link" onClick={() => more(initial)}>
              {tr('收起')}
            </button>
          )}
        </div>
      )}
    </>
  )
}

function Summary({ report }: { report: Report }) {
  const [days, range] = useState(7)
  const [filter, show] = useState(0)
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - days + 1)
  const events = report.events.filter((e) => e.at >= start.getTime())
  const calls = events.filter((e) => e.state)
  const failed = calls.filter((e) => e.state === 'failed').length
  const unknown = calls.filter((e) => e.state === 'unknown').length
  const sessions = new Map<string, Activity & { calls: number; count: number }>()
  for (const e of events) {
    if (!e.session) continue
    const row = sessions.get(e.session) ?? { ...e, calls: 0, count: 0 }
    if (e.state) row.calls++
    row.count += e.images ?? 0
    sessions.set(e.session, row)
  }
  const recent = [...sessions.values()].sort(
    (a, b) => Number(b.session === report.current) - Number(a.session === report.current),
  )
  const shown = filter === 2 ? calls : filter === 1 ? events.filter((e) => !e.state) : events
  const stats = [
    [tr('页面访问'), number(events.filter((e) => e.action === 'visit').length)],
    [tr('AI 请求'), number(calls.length)],
    [tr('返回图片'), number(calls.reduce((sum, e) => sum + (e.images || 0), 0))],
    [
      tr('已报告的 Token'),
      calls.some((e) => e.tokens != null)
        ? number(calls.reduce((sum, e) => sum + (e.tokens || 0), 0))
        : '—',
    ],
    [
      tr('图片费用估算'),
      calls.some((e) => e.cost != null) ? money(calls.reduce((sum, e) => sum + (e.cost || 0), 0)) : '—',
    ],
  ]
  return (
    <>
      <section className="an-panel">
        <div className="an-heading">
          <h2>{tr('用量概览')}</h2>
          <div className="an-tabs">
            {[1, 7, 30].map((d) => (
              <button key={d} aria-pressed={days === d} onClick={() => range(d)}>
                {d === 1 ? tr('今日') : d === 7 ? tr('近 7 天') : tr('近 30 天')}
              </button>
            ))}
          </div>
        </div>
        <div className="an-stats">
          {stats.map(([label, value]) => (
            <div key={label}>
              <small>{label}</small>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
        <p className="an-note">
          {failed + unknown > 0 && (
            <>{tr('请求失败 {0} 次，结果未知 {1} 次。', number(failed), number(unknown))} </>
          )}
          {tr('仅统计已返回的用量，估价只含图片模型。实际费用以 OpenAI 账单为准。')}
        </p>
      </section>
      <section className="an-panel">
        <div className="an-heading">
          <h2>
            <MonitorSmartphone />
            {tr('最近登录的设备')}
            <small>{number(recent.length)}</small>
          </h2>
          <small>{tr('按登录会话分组，同一设备可出现多次。')}</small>
        </div>
        <List key={days} rows={recent} places={report.places} initial={5} current={report.current} />
      </section>
      <section className="an-panel">
        <div className="an-heading">
          <h2>
            <History />
            {tr('活动记录')}
            <small>{number(shown.length)}</small>
          </h2>
          <div className="an-tabs">
            {[tr('全部'), tr('访问与登录'), tr('AI 请求')].map((label, i) => (
              <button key={i} aria-pressed={filter === i} onClick={() => show(i)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <List key={days + '-' + filter} rows={shown} places={report.places} initial={15} />
      </section>
      <p className="an-note">
        {tr('按本地时间显示近 {0} 天内最新的 {1} 条记录。', report.days, number(report.limit))}
        {report.events.length === report.limit && tr('已达记录上限，较早的数据可能不完整。')}
      </p>
    </>
  )
}

export default function Analytics({
  github,
  owner,
  signOut,
  error,
}: {
  github?: string
  owner: boolean
  signOut: () => Promise<void>
  error: string
}) {
  const locale = useLanguage()
  const [report, set] = useState<Report>()
  const [busy, loading] = useState(true)
  const [retry, refresh] = useState(0)
  const [forbidden, deny] = useState(false)
  useEffect(() => {
    document.title = tr('全站访问与用量') + ' · gpt-image-webui'
  }, [locale])
  useEffect(() => {
    if (!owner || !github) {
      set(undefined)
      return
    }
    const c = new AbortController()
    loading(true)
    fetch('/api/analytics', { cache: 'no-store', redirect: 'error', signal: c.signal })
      .then(async (res) => {
        if (!c.signal.aborted && [401, 403, 404].includes(res.status)) deny(true)
        if (!res.ok) throw Error()
        const data = await res.json()
        if (!c.signal.aborted) set(data)
      })
      .catch(() => {
        if (!c.signal.aborted) set(undefined)
      })
      .finally(() => {
        if (!c.signal.aborted) loading(false)
      })
    return () => c.abort()
  }, [retry, owner, github])
  const authorized = github && owner && !forbidden
  return (
    <main className="analytics">
      <div className="row between wrap">
        <a href="/">
          <ArrowLeft />
          {tr('返回工作台')}
        </a>
        <div className="row">
          <LanguagePicker />
          {authorized && (
            <button className="icon" aria-label={tr('退出登录')} title={tr('退出登录')} onClick={signOut}>
              <LogOut />
            </button>
          )}
        </div>
      </div>
      <div className="row between">
        <h1>{tr('全站访问与用量')}</h1>
        {authorized && (
          <button
            className="secondary"
            aria-label={tr('刷新')}
            disabled={busy}
            onClick={() => refresh(retry + 1)}
          >
            <RefreshCw />
            {tr('刷新')}
          </button>
        )}
      </div>
      {!authorized ? (
        <section className="an-panel an-gate">
          <ShieldCheck size={30} />
          <p>
            {github ? tr('仅限站点管理员使用已绑定的 GitHub 账号查看。') : tr('本站未启用访问与用量统计。')}
          </p>
          {github && (
            <a className="access-github" href={github + '/api/auth?op=github&target=analytics'}>
              {tr('使用 GitHub 登录')}
            </a>
          )}
          {error && (
            <p className="danger" role="alert">
              {error}
            </p>
          )}
        </section>
      ) : report ? (
        <Summary report={report} />
      ) : (
        <p role="status">{busy ? tr('正在读取统计…') : tr('暂时无法读取统计，请刷新重试。')}</p>
      )}
    </main>
  )
}
