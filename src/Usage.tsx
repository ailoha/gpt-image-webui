import { tr, language } from './i18n.ts'
import { useState } from 'react'
import { Modal } from './ui'
import { grants } from './storage'
import {
  asUsd,
  periods,
  day,
  totals,
  shortModel,
  saveFile,
  toCsv,
  type RecordRow,
  type Limits,
} from './workflow'

function usageTypes(rows: RecordRow[], key: 'model' | 'size' | 'quality' | 'format') {
  const m = new Map<string, number>()
  for (const r of rows) if (r.count) m.set(r[key], (m.get(r[key]) || 0) + r.count)
  const total = totals(rows).images
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => (
      <div className="wu-rank" key={name}>
        <span>{shortModel(name)}</span>
        <meter value={n} max={total || 1} />
        <small>
          {n}
          {tr(' 张 · ')}
          {Math.round((n / total) * 100)}%
        </small>
      </div>
    ))
}
export default function Usage({
  rows,
  limits,
  save,
  close,
  clear,
}: {
  rows: RecordRow[]
  limits: Limits
  save: (v: Limits) => void
  close: () => void
  clear: () => void
}) {
  const [tab, setTab] = useState('用量概览')
  const [values, setValues] = useState(limits)
  const [more, setMore] = useState(40)
  const p = periods(rows, limits)
  const charts = p.days.map((d) => totals(rows.filter((r) => day(r.time) === d)))
  const max = Math.max(0.0001, ...charts.map((v) => v.cost))
  const amount = limits.amount
  const total = p.all
  const percent = amount ? (100 * p.cycle.cost) / amount : 0
  const [error, setError] = useState('')
  return (
    <Modal title={tr('用量与预算')} onClose={close} wide>
      <div className="wk-stack">
        <div className="wk-tabs">
          {['用量概览', '请求记录', '预算设置'].map((t) => (
            <button key={t} aria-pressed={t === tab} onClick={() => setTab(t)}>
              {tr(t)}
            </button>
          ))}
        </div>
        {tab === '用量概览' && (
          <>
            <div className="wu-grid">
              {[p.today, p.week, p.month, total].map((t, i) => (
                <div key={i}>
                  <span>{[tr('今日'), tr('近 7 天'), tr('本月'), tr('全部')][i]}</span>
                  <strong>{asUsd(t.cost)}</strong>
                  <small>
                    {t.images}
                    {tr(' 张 · ')}
                    {t.unpriced}
                    {tr(' 项费用不完整')}
                  </small>
                </div>
              ))}
            </div>
            {amount > 0 ? (
              <div className="wk-stack">
                <div className="row between wrap">
                  <b>
                    {tr('本期预计剩余 ')}
                    {asUsd(Math.max(0, amount - p.cycle.cost))}
                  </b>
                  <span>
                    {tr('已用 ')}
                    {percent.toFixed(1)}
                    {tr('% · 预算 ')}
                    {asUsd(amount)} {limits.expires ? '· ' + limits.expires + tr(' 到期') : ''}
                  </span>
                </div>
                <progress value={Math.min(100, percent)} max="100" />
              </div>
            ) : (
              <button className="link" onClick={() => setTab('预算设置')}>
                {tr('设置赠送额度、到期日和消费提醒')}
              </button>
            )}
            <div className="wu-cols">
              <div className="wk-stack">
                <h3>{tr('近七天预计费用')}</h3>
                <div className="wu-chart">
                  {charts.map((t, i) => (
                    <div key={i}>
                      <small>{Number(t.cost.toFixed(3))}</small>
                      <i style={{ height: Math.max(2, (100 * t.cost) / max) + 'px' }} />
                      <small>{p.days[i].slice(-5)}</small>
                    </div>
                  ))}
                </div>
                <div className="wu-numbers">
                  <span>
                    {tr('请求 ')}
                    {rows.length}
                    {tr(' 次 · 完成或部分完成 ')}
                    {total.success}
                    {tr(' 次 · 失败')} {rows.filter((r) => r.status === '失败').length}
                    {tr(' 次')}
                  </span>
                  <span>
                    {tr('成功率 ')}
                    {rows.length ? ((total.success * 100) / rows.length).toFixed(1) + '%' : '—'}
                    {tr(' · 平均耗时')}{' '}
                    {total.success ? (total.duration / total.success / 1000).toFixed(1) + tr(' 秒') : '—'}
                  </span>
                  <span>
                    {tr('图片接口 Token　输入 ')}
                    {total.input.toLocaleString(language())}
                    {tr('　输出')} {total.output.toLocaleString(language())}
                  </span>
                  <span>
                    {tr('主模型与 SVG 编写　')}
                    {total.other.toLocaleString(language())} Token
                  </span>
                  {Array.from(new Set(rows.filter((r) => r.count).map((r) => r.model))).map((m) => {
                    const parts = rows.filter((r) => r.model === m && r.count)
                    const priced = totals(parts.filter((r) => r.cost != null && !r.partial))
                    return (
                      <span key={m}>
                        {shortModel(m)}　{(totals(parts).duration / parts.length / 1000).toFixed(1)}
                        {tr(' 秒/次 ·')}{' '}
                        {priced.images ? asUsd(priced.cost / priced.images) + tr('/张') : tr('暂无均价')}
                      </span>
                    )
                  })}
                </div>
              </div>
              <div className="wk-stack">
                <h3>{tr('作品分布')}</h3>
                {total.images ? (
                  (['model', 'quality', 'size', 'format'] as const).map((k) => (
                    <div key={k}>{usageTypes(rows, k)}</div>
                  ))
                ) : (
                  <p className="muted">{tr('生成后可查看各模型、画质、分辨率和格式的占比。')}</p>
                )}
              </div>
            </div>
          </>
        )}
        {tab === '请求记录' && (
          <>
            <div className="row wrap">
              <button
                className="secondary"
                onClick={() => saveFile(new Blob([toCsv(rows)], { type: 'text/csv' }), 'usage.csv')}
              >
                {tr('导出 CSV')}
              </button>
              <button
                className="secondary"
                onClick={() =>
                  saveFile(
                    new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }),
                    'usage.json',
                  )
                }
              >
                {tr('导出 JSON')}
              </button>
              <button
                className="link danger"
                onClick={() => {
                  if (confirm(tr('清除本地请求记录？预算统计将归零，作品不受影响。'))) clear()
                }}
              >
                {tr('清空记录')}
              </button>
            </div>
            {!rows.length && <p>{tr('尚无请求记录')}</p>}
            {rows.slice(0, more).map((r) => (
              <details key={r.id} className="wk-record">
                <summary>
                  {new Date(r.time).toLocaleString(language())} · {tr(r.kind)} · {shortModel(r.model)} ·{' '}
                  {tr(r.status)} ·{' '}
                  {r.cost != null
                    ? tr('约 ') + asUsd(r.cost) + (r.partial ? tr('（部分）') : '')
                    : tr('费用未知')}
                </summary>
                <div className="wu-numbers">
                  <span>
                    {r.size} · {r.quality} · {r.format} · {r.count}
                    {tr(' 张 · ')}
                    {(r.duration / 1000).toFixed(1)}
                    {tr(' 秒')}
                  </span>
                  <span>
                    {tr('文本输入 ')}
                    {r.text ?? '—'}
                    {tr('　图片输入 ')}
                    {r.images ?? '—'}
                    {tr('　输出 ')}
                    {r.output ?? '—'}
                    {tr('　主模型')} {r.main ?? '—'}　SVG {r.svg ?? '—'}
                  </span>
                  <span>
                    {tr('本地编号 ')}
                    {r.id}
                  </span>
                  <span>
                    {tr('OpenAI 请求 ')}
                    {r.request ?? '—'} {r.error || ''}
                  </span>
                  {r.estimated && <span>{tr('使用提交前估值，实际用量未确认。')}</span>}
                </div>
              </details>
            ))}
            {rows.length > more && (
              <button className="link" onClick={() => setMore(more + 40)}>
                {tr('加载更多')}
              </button>
            )}
          </>
        )}
        {tab === '预算设置' && (
          <form
            className="wk-stack"
            onSubmit={(e) => {
              e.preventDefault()
              if (values.expires && values.from > values.expires)
                return setError(tr('起始日须早于或等于到期日。'))
              save(values)
              setTab('用量概览')
              setError('')
            }}
          >
            <div className="wk-fields">
              {(['amount', 'from', 'expires', 'confirm', 'daily', 'monthly'] as const).map((k, i) => (
                <label key={k} className="inputLabel">
                  {
                    [
                      tr('本期赠额（美元）'),
                      tr('本期起始日'),
                      tr('额度到期日'),
                      tr('单次确认金额（美元）'),
                      tr('每日上限（美元）'),
                      tr('每月上限（美元）'),
                    ][i]
                  }
                  {typeof values[k] === 'number' ? (
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder={tr('不限')}
                      value={values[k] || ''}
                      onChange={(e) => setValues({ ...values, [k]: Number(e.target.value) })}
                    />
                  ) : (
                    <input
                      type="date"
                      value={values[k]}
                      onChange={(e) => setValues({ ...values, [k]: e.target.value })}
                    />
                  )}
                </label>
              ))}
            </div>
            <div className="row wrap">
              {tr('消费提醒')}{' '}
              {[50, 80, 90].map((n) => (
                <label className="row" key={n}>
                  <input
                    type="checkbox"
                    checked={values.thresholds.includes(n)}
                    onChange={(e) =>
                      setValues({
                        ...values,
                        thresholds: e.target.checked
                          ? [...values.thresholds, n]
                          : values.thresholds.filter((t) => t !== n),
                      })
                    }
                  />
                  {n}%
                </label>
              ))}
            </div>
            <p className="muted">
              {tr(
                '金额留空或填 0 关闭限制。按本机日期统计，起始日留空会计入全部历史。到期前 3 天开始提醒。达到本地日、月上限会暂停新请求。金额未知时须确认。',
              )}
            </p>
            {error && <p className="bad">{error}</p>}
            <button className="primary">{tr('保存预算')}</button>
          </form>
        )}
        <p className="fineprint">
          {tr(
            '统计范围为此浏览器在本站的请求。费用根据已返回的用量或输出估算，无法覆盖其他应用、缺失用量和所有输入费用。中断也可能收费。赠额用完会继续扣除已购余额。请核对',
          )}{' '}
          <a href={grants} target="_blank" rel="noreferrer">
            {tr('官方额度')}
          </a>{' '}
          {tr('和')}{' '}
          <a href="https://platform.openai.com/usage" target="_blank" rel="noreferrer">
            {tr('实际用量')}
          </a>
          。
        </p>
      </div>
    </Modal>
  )
}
