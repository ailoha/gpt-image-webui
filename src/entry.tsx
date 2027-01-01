import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Eye, EyeOff, LockKeyhole } from 'lucide-react'
import { projectName, storageKeys } from './storage'
import { webHeaders, writeOptions } from './transport'
import './styles.css'
import { tr, initialLanguage, changeLanguage } from './i18n'
import { LanguagePicker, useLanguage } from './LanguagePicker'
import './access.css'

const isAnalytics = /^\/analytics\/?$/.test(location.pathname)
const Analytics = lazy(() => import('./Analytics'))
const Workspace = lazy(() => import('./main'))
export type Account = {
  authenticated: true
  method: 'password' | 'github' | 'public'
  ready: boolean
  background?: boolean
  analytics?: boolean
  expires?: number
  scope: string
}
type Access = {
  configured: boolean
  github: boolean
  githubOrigin?: string
  analytics?: boolean
  password: boolean
  setupIssue?: 'password_length' | 'password_invalid' | 'github' | 'conflict'
} & (Account | { authenticated: false })
const eventKey = projectName + ':work:'
const denied = new URLSearchParams(location.search).get('auth') === 'denied'
if (denied) history.replaceState(null, '', location.pathname)
try {
  const theme = localStorage.getItem(storageKeys.theme)
  document.documentElement.dataset.theme =
    theme || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')
} catch {
  /* Optional. */
}

function Loading() {
  return (
    <div className="access-page" role="status">
      <span className="access-wait">{tr('正在打开工作台…')}</span>
    </div>
  )
}
function setupMessage(issue: Access['setupIssue']) {
  switch (issue) {
    case 'password_length':
      return tr(
        '密码登录已停用。ACCESS_PASSWORD 至少需要 12 个字符。含汉字时，汉字、标点和全角符号合计至少 8 个即可。上限为 256 个字符。修改后请重新部署。',
      )
    case 'password_invalid':
      return tr(
        '密码登录已停用。请为 ACCESS_PASSWORD 设置独立的单行密码，不能使用 API 密钥，然后重新部署。',
      )
    case 'github':
      return tr('GitHub 登录配置不完整。请检查 GitHub 凭据、用户编号和站点地址后重新部署。')
    case 'conflict':
      return tr('公开访问和登录配置冲突。请关闭公开访问或移除登录凭据后重新部署。')
    default:
      return tr('请站点管理员检查访问密码或 GitHub 登录配置后重新部署。')
  }
}

function Entry() {
  useLanguage()
  const [status, setStatus] = useState<Access>()
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState(denied ? '此 GitHub 账号未获许可，或授权已过期。' : '')
  const [visible, reveal] = useState(false)
  const [idle, setIdle] = useState(() => {
    try {
      return Number(localStorage.getItem(eventKey + 'idle')) || 0
    } catch {
      return 0
    }
  })
  const pending = useRef(0)

  async function check(visit = false) {
    const seq = ++pending.current
    try {
      const r = await fetch('/api/auth', {
        cache: 'no-store',
        redirect: 'error',
        ...(visit && { headers: { 'x-image-visit': '1' } }),
      })
      if (!r.ok) throw Error()
      const data = await r.json()
      if (seq === pending.current) setStatus(data)
    } catch {
      if (seq === pending.current) warn('无法连接站点，请检查网络并重试。')
    }
  }

  async function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const password = new FormData(form).get('password')
    // HTML maxLength counts UTF-16 units and can silently cut a pasted CJK password.
    if (typeof password !== 'string' || Array.from(password).length > 256) {
      warn('访问密码最多 256 个字符。')
      return
    }
    const seq = ++pending.current
    setBusy(true)
    warn('')
    try {
      const r = await fetch('/api/auth?op=login', {
        ...writeOptions,
        headers: { ...webHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      if (seq !== pending.current) return
      if (!r.ok) {
        warn(
          r.status === 429
            ? '尝试次数过多，请稍后再试。'
            : r.status === 401
              ? '访问密码不正确，请重试。'
              : '登录失败，请刷新页面后重试。',
        )
        return
      }
      const data = await r.json()
      if (seq !== pending.current) return
      form.reset()
      reveal(false)
      setStatus(data)
    } catch {
      warn('登录失败，请检查网络后再试。')
    } finally {
      setBusy(false)
    }
  }
  async function signOut() {
    ++pending.current
    setStatus((s) => s && { ...s, authenticated: false })
    setBusy(true)
    warn('')
    try {
      const r = await fetch('/api/auth?op=logout', { ...writeOptions, headers: webHeaders })
      if (!r.ok) throw Error()
      try {
        localStorage.setItem(eventKey + 'lock', crypto.randomUUID())
      } catch {
        /* Optional. */
      }
    } catch {
      warn('尚未完成服务端退出。请联网后重新退出，或清除此网站的 Cookie。')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void check(location.pathname === '/')
    const expire = () => {
      ++pending.current
      setStatus((s) => s && { ...s, authenticated: false })
      warn('登录已过期，请重新登录。')
    }
    const storage = (e: StorageEvent) => {
      if (e.key === eventKey + 'lock') {
        ++pending.current
        setStatus((s) => s && { ...s, authenticated: false })
        warn('')
      }
      if (e.key === eventKey + 'purge' || e.key === null) location.reload()
      if (e.key === eventKey + 'idle') setIdle(Number(e.newValue) || 0)
    }
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) {
        setStatus(undefined)
        void check()
      }
    }
    window.addEventListener('session-expired', expire)
    window.addEventListener('storage', storage)
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('session-expired', expire)
      window.removeEventListener('storage', storage)
      window.removeEventListener('pageshow', restore)
    }
  }, [])
  useEffect(() => {
    if (!status?.authenticated || status.method === 'public') return
    let last = Date.now()
    const expires = (status.expires || 0) * 1000
    const tick = () => {
      if (Date.now() >= expires || (idle && Date.now() - last >= idle * 60000)) void signOut()
    }
    const activity = () => {
      tick()
      last = Date.now()
    }
    const timer = setInterval(tick, 5000)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('pointerdown', activity)
    window.addEventListener('keydown', activity)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('pointerdown', activity)
      window.removeEventListener('keydown', activity)
    }
  }, [status, idle])

  if (isAnalytics && status)
    return (
      <Suspense fallback={<Loading />}>
        <Analytics
          github={status.analytics ? status.githubOrigin : undefined}
          owner={status.authenticated && status.method === 'github'}
          signOut={signOut}
          error={error ? tr(error) : ''}
        />
      </Suspense>
    )

  if (status?.authenticated)
    return (
      <Suspense fallback={<Loading />}>
        <Workspace
          account={status}
          idle={idle}
          setIdle={(minutes) => {
            setIdle(minutes)
            try {
              localStorage.setItem(eventKey + 'idle', String(minutes))
            } catch {
              /* Optional. */
            }
          }}
          signOut={signOut}
        />
      </Suspense>
    )
  if (!status && !error) return <Loading />
  const github = status?.github ? status.githubOrigin + '/api/auth?op=github' : ''
  return (
    <main className="access-page">
      <section className="access-panel" aria-labelledby="welcome">
        <div className="access-art">
          <img alt="" src="/examples/whale-sm.webp" />
          <div className="access-brand">
            <img src="/logo.svg" width="28" height="28" alt="" />
            {projectName}
          </div>
        </div>
        <div className="access-content">
          <div className="access-title">
            <h1 id="welcome">
              {status?.configured ? tr('登录工作台') : status ? tr('站点尚未配置') : tr('暂时无法连接')}
            </h1>
            <LanguagePicker />
          </div>
          {status?.configured ? (
            <>
              {status.password && (
                <form onSubmit={signIn} className="access-form">
                  <input hidden readOnly autoComplete="username" name="username" value="studio" />
                  <div className="access-field">
                    <LockKeyhole aria-hidden="true" />
                    <input
                      required
                      aria-label={tr('访问密码')}
                      type={visible ? 'text' : 'password'}
                      placeholder={tr('输入访问密码')}
                      name="password"
                      autoComplete="current-password"
                    />
                    <button
                      className="icon"
                      type="button"
                      aria-label={visible ? tr('隐藏密码') : tr('显示密码')}
                      onClick={() => reveal(!visible)}
                    >
                      {visible ? <EyeOff /> : <Eye />}
                    </button>
                  </div>
                  <button className="primary" type="submit" disabled={busy}>
                    {busy ? tr('请稍候…') : tr('进入工作台')}
                  </button>
                </form>
              )}
              {github && status.password && <div className="access-or">{tr('或')}</div>}
              {github && (
                <a className="access-github" href={github}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 .7a11.6 11.6 0 0 0-3.67 22.6c.58.1.79-.25.79-.56v-2.15c-3.23.7-3.91-1.37-3.91-1.37-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.71.08-.71 1.17.08 1.78 1.19 1.78 1.19 1.03 1.77 2.71 1.26 3.37.96.11-.75.4-1.26.73-1.55-2.58-.29-5.29-1.29-5.29-5.74 0-1.27.45-2.31 1.19-3.12-.12-.29-.52-1.48.12-3.08 0 0 .97-.32 3.19 1.19a11 11 0 0 1 5.82 0c2.21-1.51 3.19-1.19 3.19-1.19.64 1.6.24 2.79.12 3.08a4.5 4.5 0 0 1 1.19 3.12c0 4.46-2.72 5.44-5.3 5.73.41.36.79 1.08.79 2.17v3.2c0 .31.21.67.8.56A11.6 11.6 0 0 0 12 .7Z" />
                  </svg>
                  {tr('使用 GitHub 登录')}
                </a>
              )}
              {status.analytics && (
                <p className="access-note">
                  {tr('本站记录访问时间、设备类型、完整 IP 地址、IP 所在的大致省市和 AI 用量。')}
                </p>
              )}
              {status.setupIssue ? (
                <p role="status" className="access-issue">
                  {setupMessage(status.setupIssue)}
                </p>
              ) : (
                <p className="access-note">{tr('仅限获得授权的用户访问')}</p>
              )}
            </>
          ) : status ? (
            <p role="status" className="access-issue">
              {setupMessage(status.setupIssue)}
            </p>
          ) : (
            <button className="secondary" onClick={() => location.reload()}>
              {tr('重新加载')}
            </button>
          )}
          {error && (
            <p role="alert" className="danger">
              {tr(error)}
            </p>
          )}
        </div>
      </section>
    </main>
  )
}

void changeLanguage(initialLanguage())
  .catch(() => changeLanguage('zh-CN'))
  .then(() => {
    createRoot(document.getElementById('root')!).render(<Entry />)
  })
