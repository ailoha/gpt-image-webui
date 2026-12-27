import { basic, profiles, vaultKey, storeProfile, type Profile, settingsSlot } from './profiles'
import { storageKeys } from './storage'
import { writeLocal } from './workflow'
import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck } from 'lucide-react'
import { checkKey } from './api'
import { prefs } from './studio'
import { Modal } from './ui'
import { seal, unseal } from './vault'

export const grants = 'https://platform.openai.com/settings/organization/billing/credit-grants'

export default function Keys({
  active: session,
  profile,
  pro,
  clearAll,
  apply,
  onClose,
}: {
  active: string
  profile: Profile
  pro: boolean
  clearAll: () => void
  apply: (key: string, message: string, p?: Profile) => void
  onClose: () => void
}) {
  const [entry, select] = useState(profile)
  const accounts = profiles()
  const active = entry.id === profile.id ? session : ''
  const VAULT = vaultKey(entry.id)
  const saved = prefs.get(VAULT)
  function switchTo(p: Profile) {
    select(p)
    setReport('')
    setError('')
    setPass('')
    setShow(false)
    setForget(false)
    const has = !!prefs.get(vaultKey(p.id)),
      sameId = p.id === profile.id
    setKey(sameId ? session : '')
    setUnlock(has && (!sameId || !session))
    setRemember(has)
  }
  const [unlock, setUnlock] = useState(Boolean(saved && !active))
  const [key, setKey] = useState(active)
  const [remember, setRemember] = useState(Boolean(saved))
  const [pass, setPass] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState('')
  const [error, setError] = useState('')
  const [forget, setForget] = useState(false)
  const request = useRef<AbortController | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      request.current?.abort()
    }
  }, [])
  const same = !!saved && key.trim() === active && !!active
  async function run(test: boolean) {
    if (busy) return
    setBusy(true)
    setReport('')
    setError('')
    try {
      if (
        !entry.name.trim() ||
        [entry.name, entry.project, entry.organization].some((v) => /sk-/i.test(v)) ||
        [entry.project, entry.organization].some((v) => v && !/^[a-z0-9_.:-]{1,128}$/i.test(v))
      ) {
        setError('请检查配置名称和 ID，密钥只可填入 Key 栏。')
        return
      }
      let token = key.trim()
      if (unlock && saved) {
        try {
          token = await unseal(saved, pass)
        } catch {
          setError('解锁失败，请检查口令。忘记口令时可清除后重新输入 Key。')
          return
        }
      }
      if (!/^[\x21-\x7E]{8,}$/.test(token)) {
        setError('请填写完整的 API Key，不能含有空格。')
        return
      }
      if (test) {
        const controller = new AbortController()
        request.current = controller
        const timer = setTimeout(() => controller.abort(), 15000)
        try {
          const ids = await checkKey(token, controller.signal, entry)
          setReport(
            ids.length
              ? '模型列表可见 ' +
                  ids.map((id) => (id.endsWith('flare') ? 'Flare' : 'Sunburst')).join(' 和 ') +
                  '。实际使用以生图权限为准。'
              : '连接成功，列表中未找到 2.6。请检查所选组织和模型权限。',
          )
        } catch (e) {
          setError(
            controller.signal.aborted ? '检测超时，请检查与 OpenAI 的网络连接。' : (e as Error).message,
          )
        } finally {
          clearTimeout(timer)
        }
        return
      }
      if (!unlock) {
        if (remember && !same) {
          if (pass.trim().length < 8) {
            setError('请设置至少 8 位的独立解锁口令。')
            return
          }
          const data = await seal(token, pass)
          if (!alive.current) return
          if (!prefs.set(VAULT, data)) {
            setError('浏览器不允许写入，请取消勾选后临时使用。')
            return
          }
        }
        if (!remember && saved && !prefs.set(VAULT)) {
          setError('无法删除保存的密钥，请检查存储设置。')
          return
        }
      }
      if (alive.current) {
        storeProfile(entry)
        apply(
          token,
          unlock ? '已解锁本机密钥' : remember ? '已在本机加密保存' : '本页已启用 API Key',
          entry,
        )
      }
    } catch {
      setError('本机加密不可用，请使用 HTTPS 或改为临时使用。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="API Key 设置" onClose={onClose}>
      <form
        className="stack keyform"
        onSubmit={(e) => {
          e.preventDefault()
          void run(false)
        }}
        autoComplete="off"
      >
        <div className="infobox">
          <ShieldCheck size={19} />
          <p>
            浏览器直连 OpenAI。请在可信设备上使用领取额度的组织下的专用项目
            Key，避免高权限扩展读取已解锁的密钥。
          </p>
        </div>
        {(pro || accounts.length > 1) && (
          <div className="row between">
            <select
              className="wk-input fill"
              aria-label="密钥配置"
              disabled={busy}
              value={entry.id}
              onChange={(e) => switchTo(accounts.find((v) => v.id === e.target.value)!)}
            >
              {accounts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              {!accounts.some((a) => a.id === entry.id) && <option value={entry.id}>新配置</option>}
            </select>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                switchTo({ ...basic, id: crypto.randomUUID(), name: '配置 ' + (accounts.length + 1) })
              }
            >
              新增配置
            </button>
          </div>
        )}
        {!unlock && (
          <>
            <label className="inputLabel">
              <span className="row between">
                OpenAI API Key{' '}
                <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">
                  获取 Key <ExternalLink />
                </a>
              </span>
              <span className="secret">
                <input
                  type={show ? 'text' : 'password'}
                  placeholder="sk-…"
                  value={key}
                  maxLength={1024}
                  onChange={(e) => {
                    setKey(e.target.value)
                    setReport('')
                    setError('')
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoFocus
                />
                <button
                  type="button"
                  className="icon"
                  aria-label={show ? '隐藏密钥' : '显示密钥'}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff /> : <Eye />}
                </button>
              </span>
            </label>
            <label className="row">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              在此浏览器加密保存 Key
            </label>
            {!remember && (
              <p className="hint">
                {saved ? '应用后会删除本机保存的密钥。' : ''}刷新或关闭页面后需要重新输入。
              </p>
            )}
          </>
        )}
        {(unlock || (remember && !same)) && (
          <label className="inputLabel">
            {unlock ? '输入本机解锁口令' : '设置本机解锁口令'}
            <input
              value={pass}
              autoFocus={unlock}
              autoComplete="new-password"
              type="password"
              placeholder={unlock ? '解锁已保存的 API Key' : '至少 8 位，请勿使用账户密码'}
              onChange={(e) => {
                setPass(e.target.value)
                setError('')
              }}
            />
            <span className="muted">口令仅用于本机加密，不会保存。每次重新打开都需要解锁。</span>
          </label>
        )}
        <details className="wk-record" key={entry.id} open={!accounts.some((a) => a.id === entry.id)}>
          <summary>连接与安全设置 {entry.minutes ? '· ' + entry.minutes + ' 分钟后锁定' : ''}</summary>
          <div className="wk-stack">
            <small className="muted">
              本机网络出口 → api.openai.com。Vercel 提供页面，无请求中转。配置名称和 ID 明文保存在本机。
            </small>
            {pro &&
              (['name', 'organization', 'project'] as const).map((k, i) => (
                <label key={k} className="inputLabel">
                  {['配置名称', 'Organization ID（可选）', 'Project ID（可选）'][i]}
                  <input
                    disabled={busy}
                    type="text"
                    value={entry[k]}
                    maxLength={128}
                    onChange={(e) => select({ ...entry, [k]: e.target.value.trim() })}
                  />
                </label>
              ))}
            <label className="inputLabel">
              空闲自动锁定
              <select
                className="wk-input"
                value={entry.minutes}
                onChange={(e) => select({ ...entry, minutes: +e.target.value })}
              >
                {[0, 5, 15, 30, 60].map((n) => (
                  <option key={n} value={n}>
                    {n ? n + ' 分钟' : '关闭'}
                  </option>
                ))}
              </select>
            </label>
            <small className="muted">
              锁定会清除本页队列、对话和未保存草稿，中止等待并通知其他标签页。已提交的任务仍可能计费。
            </small>
            {entry.id !== 'main' && (
              <button
                type="button"
                className="link danger"
                onClick={() => {
                  if (!confirm('删除这组密钥、配置和对应的生成设置？')) return
                  prefs.set(VAULT)
                  prefs.set(settingsSlot(storageKeys.settings, entry.id))
                  writeLocal(
                    'profiles',
                    accounts.filter((p) => p.id !== entry.id),
                  )
                  if (profile.id === entry.id) {
                    storeProfile(accounts[0])
                    apply('', '已删除配置', accounts[0])
                  } else switchTo(profile)
                }}
              >
                删除配置
              </button>
            )}
            <button type="button" className="link danger" disabled={busy} onClick={clearAll}>
              清除本站所有本地数据
            </button>
          </div>
        </details>
        {error && (
          <div className="bad" role="alert">
            {error}
          </div>
        )}
        {report && (
          <div className="feedback" role="status">
            {report}
          </div>
        )}
        <div className="row">
          {!unlock && (
            <button
              type="button"
              className="secondary"
              disabled={!key.trim() || busy}
              onClick={() => void run(true)}
            >
              检测连接
            </button>
          )}
          <button type="submit" className="primary fill" disabled={busy}>
            {busy ? <LoaderCircle className="spin" /> : unlock ? <LockKeyhole /> : <KeyRound />}
            {unlock ? '解锁密钥' : remember ? '保存并使用' : '仅本次使用'}
          </button>
        </div>
        <div className="row between wrap">
          {unlock && (
            <button
              className="link"
              type="button"
              disabled={busy}
              onClick={() => {
                setUnlock(false)
                setPass('')
                setError('')
              }}
            >
              换一个 Key
            </button>
          )}
          {active && (
            <button className="link" type="button" disabled={busy} onClick={() => apply('', '密钥已锁定')}>
              立即锁定
            </button>
          )}
          {(active || saved) && (
            <button
              type="button"
              className="link danger"
              disabled={busy}
              onClick={() => {
                if (!forget) {
                  setForget(true)
                  return
                }
                if (saved && !prefs.set(VAULT)) {
                  setError('删除失败，请检查浏览器存储权限。')
                  return
                }
                if (profile.id === entry.id) apply('', '已清除本机和本页的密钥')
                else switchTo(profile)
              }}
            >
              {forget ? '确认清除本机密钥' : '清除密钥'}
            </button>
          )}
        </div>
        <div className="fineprint">
          赠送额度当期到期，用完后可能继续扣除已购余额。检测只读取模型列表，不生成图片。
          <div className="row">
            <a href={grants} target="_blank" rel="noreferrer">
              查看额度 <ExternalLink />
            </a>
            <a href="https://platform.openai.com/usage" target="_blank" rel="noreferrer">
              查看用量 <ExternalLink />
            </a>
          </div>
        </div>
      </form>
    </Modal>
  )
}
