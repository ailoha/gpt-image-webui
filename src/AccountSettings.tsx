import { language, tr } from './i18n.ts'
import { useEffect, useRef, useState } from 'react'
import { ChartNoAxesColumn, LogOut, ShieldCheck } from 'lucide-react'
import { checkConnection } from './api'
import { Modal, Select } from './ui'
import { LanguagePicker } from './LanguagePicker'
import type { Account } from './entry'
export type SessionProps = {
  account: Account
  idle: number
  setIdle: (n: number) => void
  signOut: () => Promise<void>
}
export default function AccountSettings({
  account,
  idle,
  setIdle,
  signOut,
  close,
  clearAll,
  pending,
  background,
  setBackground,
  awake,
  setAwake,
}: SessionProps & {
  background: boolean
  setBackground: (v: boolean) => void
  awake: boolean
  setAwake: (v: boolean) => void
  pending: boolean
  close: () => void
  clearAll: () => void
}) {
  const [report, show] = useState<string[] | string>('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const open = account.method === 'public'
  useEffect(() => () => controller.current?.abort(), [])
  async function check() {
    const c = new AbortController()
    controller.current = c
    setBusy(true)
    show('')
    try {
      const models = await checkConnection(c.signal)
      show(models.map((m) => (m.endsWith('flare') ? 'Flare' : 'Sunburst')))
    } catch (e) {
      if (!c.signal.aborted) show((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={tr('访问与设置')} onClose={close}>
      <div className="wk-stack">
        <div className="row between">
          <span>{tr('界面语言')}</span>
          <LanguagePicker />
        </div>
        {account.ready && account.background && (
          <div>
            <label className="row">
              <input
                type="checkbox"
                checked={background}
                onChange={(e) => setBackground(e.target.checked)}
              />
              {tr('后台生成')}
            </label>
            <small className="muted">
              {background
                ? tr(
                    '接收后可离开，返回时自动取回。输入和结果在私有存储中临时保留，保存到作品库后删除结果，最迟在提交 24 小时后到期。后台生成不提供流式预览。',
                  )
                : tr('新任务在前台生成，请保持页面打开。已提交的后台任务仍会自动取回。')}
            </small>
          </div>
        )}
        {account.ready && navigator.wakeLock && (
          <label className="row">
            <input type="checkbox" checked={awake} onChange={(e) => setAwake(e.target.checked)} />
            {tr('生成时保持屏幕常亮')}
          </label>
        )}
        <div className="infobox">
          <ShieldCheck size={19} />
          <p>
            {open
              ? tr('公开访问')
              : account.method === 'github'
                ? tr('已通过 GitHub 授权')
                : tr('已通过密码登录')}
            {account.ready
              ? tr('。由本站后端使用站点项目的额度，请求和图片经服务器发送至 OpenAI。')
              : tr('。如需启用 AI 功能，请站点管理员配置 OPENAI_API_KEY 并重新部署。')}
          </p>
        </div>
        {open && account.ready && (
          <small className="muted">
            {tr('公开站点限单张、标准审核及本地图片，不支持存储续编或自选 SVG 模型。')}
          </small>
        )}
        {!open && (
          <>
            <div className="row between">
              <span>{account.ready ? tr('已配置服务端密钥') : tr('站点尚未配置服务端密钥')}</span>
              <button className="secondary" disabled={busy || !account.ready} onClick={check}>
                {busy ? tr('检测中…') : tr('检测连接')}
              </button>
            </div>
            {report && (
              <div role="status">
                {typeof report === 'string'
                  ? report
                  : report.length
                    ? tr('可见模型 · ') + new Intl.ListFormat(language()).format(report)
                    : tr('连接成功，未在列表中找到 GPT Image 2.6。')}
              </div>
            )}
            <small className="muted">{tr('检测只读取模型列表，无法验证生图权限或剩余额度。')}</small>
            {account.analytics && (
              <div className="group">
                <a href="/analytics" target="_blank" rel="noopener noreferrer">
                  <ChartNoAxesColumn />
                  {tr('全站访问与用量')}
                </a>
                <small>{tr('仅限站点管理员使用已绑定的 GitHub 账号查看。')}</small>
              </div>
            )}
            <Select
              label={tr('空闲自动退出')}
              value={idle}
              options={[0, 5, 15, 30, 60].map((n) => [n, n ? n + tr(' 分钟') : tr('停用')])}
              change={setIdle}
            />
            <small className="muted">
              {tr('登录有效期为 12 小时。退出会清空本页对话和未暂存的等待任务。已提交的请求仍可能计费。')}
            </small>
            <button
              className="primary"
              onClick={() => {
                if (
                  !pending ||
                  confirm(tr('有未结束的任务。退出会停止等待，已提交的请求仍可能计费。确认退出？'))
                )
                  void signOut()
              }}
            >
              <LogOut />
              {tr('退出登录')}
            </button>
          </>
        )}
        <details className="wk-record">
          <summary>{tr('本机数据')}</summary>
          <p>
            {tr(
              '作品、偏好和用量记录保存在此浏览器。共用设备请加密作品库，离开前退出。清除操作不影响服务器密钥。',
            )}
          </p>
          <button className="link danger" onClick={clearAll}>
            {tr('清除本站所有本地数据')}
          </button>
        </details>
      </div>
    </Modal>
  )
}
