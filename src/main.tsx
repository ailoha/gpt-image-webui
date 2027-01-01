import { LanguagePicker } from './LanguagePicker'
import { SaveActions } from './PhotoSave'
import { tr } from './i18n.ts'
import { useEffect, useRef, useState, type ReactEventHandler, type ReactNode } from 'react'
import {
  ArrowUpLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Expand,
  Heart,
  Images,
  Settings2,
  LayoutGrid,
  Lightbulb,
  LoaderCircle,
  Moon,
  PenLine,
  RotateCcw,
  ListChecks,
  ChartColumn,
  Layers,
  MessageCircle,
  NotebookPen,
  Sparkles,
  Sun,
  Trash2,
  WandSparkles,
  X,
} from 'lucide-react'
import { type Result, type Settings } from './api'
import { type ChatTurn } from './assistant'
import { preserveOutside } from './imageFiles'
import { useJobs, pending, type Job, type Conversation } from './useJobs'
import { previewFile, Tasks, Series } from './Tasks'
import Prompts, { defaultMain, ModelField, useDrafts } from './Prompts'
import { parseLocal, writeLocal, checkLimits } from './workflow'
import { labelGallery, readTicket, type Ticket } from './gallery'
import { acknowledge, isTemporaryResult, removeWorks } from './background'
import { useWakeLock } from './useWakeLock'
import Library, { useArtwork } from './Library'
import { Suspense, lazy } from 'react'
import { Select } from './ui'
import './workspace.css'
const Viewer = lazy(() => import('./Viewer'))
const Usage = lazy(() => import('./Usage'))

import {
  readGallery,
  saveGallery,
  lockGallery,
  clearGallery,
  defaults,
  dollars,
  isRaster,
  prefs,
  samples,
  staticImage,
  type Artwork,
} from './studio'
import { Composer, type Draft } from './Composer'
import AccountSettings, { type SessionProps } from './AccountSettings'
import { Modal, Picture } from './ui'
import { galleryDatabase, previousSite, projectName, storageKeys } from './storage'

function elapsed(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
function Waiting({ job, stop, remaining }: { job: Job; stop: () => void; remaining: boolean }) {
  const preview = job.preview
  const [time, setTime] = useState(0)
  useEffect(() => {
    const start = job.started ?? Date.now()
    const timer = setInterval(() => setTime(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="waiting">
      {preview ? (
        <Picture src={preview} alt={tr('生成中的预览')} />
      ) : (
        <div className="orb">
          <Sparkles />
        </div>
      )}
      <h3>
        <LoaderCircle className="spin" />
        {preview ? tr('正在细化预览') : tr('正在生成图像')} · {elapsed(time)}
      </h3>
      <p role="status">
        {job.remote === 'sending'
          ? tr('正在提交后台任务，请暂时保持页面打开。')
          : job.remote === 'checking'
            ? tr('正在查询原任务，不会重新提交。')
            : job.remote === 'accepted'
              ? remaining
                ? tr('当前任务已接收。仍有任务等待提交，请保持页面打开。')
                : tr('后台已接收，可以锁屏或离开。请在 24 小时内用此浏览器返回。')
              : job.remote === 'receiving'
                ? tr('正在取回后台生成的图片…')
                : tr('复杂画面可能需要几分钟，请保持页面打开。')}
      </p>
      {preview && (
        <button className="link" onClick={() => previewFile(preview)}>
          {tr('下载预览 ')}
          {(job.previewIndex ?? 0) + 1}
          {tr(' · 首张 ')}
          {((job.firstPreview ?? 0) / 1000).toFixed(1)}
          {tr(' 秒')}
        </button>
      )}
      <button className="secondary" onClick={stop}>
        {tr('停止等待')}
      </button>
    </div>
  )
}

function imageInfo(item: Artwork, measured?: string) {
  const { output_format, size } = item.settings
  if (output_format === 'svg') return tr('SVG · 矢量图')
  const format = output_format.toUpperCase()
  if (!measured) return format
  const actual = measured.replace('x', ' × ')
  const label = output_format === 'gif' ? tr('每帧 ') : ''
  if (size !== 'auto' && size !== measured)
    return format + ' · ' + label + tr('实际 ') + actual + tr(' · 请求 ') + size.replace('x', ' × ')
  return format + ' · ' + label + actual + ' px'
}

type Panel = 'series' | 'tasks' | 'usage' | 'prompts' | 'continue' | 'conversation'
function settingsFor() {
  const slot = storageKeys.settings
  const result = { ...defaults }
  try {
    const stored = JSON.parse(prefs.get(slot) || '{}')
    for (const [k, v] of Object.entries(defaults))
      if (typeof v === typeof stored[k]) Object.assign(result, { [k]: stored[k] })
    if (stored.stream === undefined && result.partial_images > 0) result.stream = true
  } catch {
    /* defaults */
  }
  result.store = false
  return result
}
type DemoProps = {
  banner: ReactNode
  previewSample: (sample: (typeof samples)[number], settings: Settings) => Promise<Artwork>
}
export default function App(session: SessionProps | DemoProps) {
  const demo = 'previewSample' in session
  const account = demo ? undefined : session.account
  const open = demo || account?.method === 'public'
  function constrain(settings: Settings): Settings {
    if (!open) return settings
    const safe: Settings = {
      ...settings,
      n: 1,
      store: false,
      moderation: 'auto',
      svg_model: '',
      svg_effort: '',
    }
    if (!demo) return safe
    const output_format =
      safe.output_format === 'gif' || safe.output_format === 'svg' ? 'png' : safe.output_format
    return { ...safe, output_format, stream: false, partial_images: 0, safety_identifier: '' }
  }
  const previewLock = useRef(false)
  const [previewing, setPreviewing] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [legacy, setLegacy] = useState(() => {
    try {
      return Object.keys(localStorage).some((k) => /^(zj|gpt-image-webui):key:v1(:|$)/.test(k))
    } catch {
      return false
    }
  })
  function removeLegacy() {
    if (!confirm(tr('删除此浏览器内旧版保存的密钥？不会删除作品，也不会撤销 OpenAI 平台密钥。'))) return
    try {
      for (const k of Object.keys(localStorage))
        if (/^(zj|gpt-image-webui):key:v1(:|$)/.test(k)) localStorage.removeItem(k)
      setLegacy(false)
    } catch {
      notify(tr('无法清除旧密钥，请检查浏览器权限'))
    }
  }
  const [library, setLibrary] = useState(false)
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark')
  const [pro, setPro] = useState(() => {
    const s = constrain(settingsFor())
    return (
      parseLocal('advanced', false) || s.moderation === 'low' || !!s.svg_effort || !!s.safety_identifier
    )
  })
  const [panel, show] = useState<Panel>()
  const [auto, setAuto] = useState(() => parseLocal('autosave', false))
  const [draft, setDraft] = useState<Draft>(() => ({
    prompt: auto ? parseLocal('draft', '') : '',
    settings: constrain(settingsFor()),
    images: [],
  }))
  const [sample, setSample] = useState(0)
  const [items, setItems] = useState<Artwork[]>([])
  const [selected, setSelected] = useState<string>()
  const [measured, setMeasured] = useState<{ id: string; size: string }>()
  const [expanded, setExpanded] = useState(false)
  const [deleting, setDeleting] = useState<Artwork>()
  const [notice, setNotice] = useState('')
  const [storageIssue, setStorageIssue] = useState('')
  const [keep, setKeep] = useState(() => prefs.get(storageKeys.keep) !== 'off')
  const savePreference = useRef(keep)
  savePreference.current = keep
  const [unsaved, setUnsaved] = useState<string[]>([])
  const [parentId, parent] = useState<string>()
  const [source, setSource] = useState<Artwork>()
  const [chat, setChat] = useState(false)
  const [model, setModel] = useState(() => parseLocal('mainModel', defaultMain))
  const [action, setAction] = useState<Conversation['action']>('auto')
  const [turns, setTurns] = useState<(ChatTurn & { id?: string })[]>([])
  const noticeTimer = useRef<number | undefined>(undefined)
  const viewer = useRef<HTMLElement>(null)
  const current = useArtwork(
    items.find((a) => a.id === selected),
    notify,
  )
  const art = samples[sample]
  const [useBackground, setBackground] = useState(() => parseLocal('background', true))
  const [awake, setAwake] = useState(() => parseLocal('awake', false))
  const background = !!account?.background && useBackground
  const q = useJobs(
    account?.scope ?? '',
    complete,
    notify,
    open,
    !!account?.background,
    background,
    keep,
    refreshGallery,
  )
  const allPending = q.jobs.filter(pending)
  const running = allPending.find((j) => j.state === '执行中')
  const chatPending = allPending.some((j) => !!j.conversation)
  const busy = !!running
  const requiresPage = allPending.some((j) => j.remote !== 'accepted' && j.remote !== 'receiving')
  useWakeLock(awake && busy, notify)
  useEffect(() => {
    if (
      running?.remote === 'accepted' &&
      !requiresPage &&
      !library &&
      !document.querySelector('dialog[open]')
    )
      viewer.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [running?.id, running?.remote, requiresPage])

  const failure = q.failure,
    setFailure = q.fail
  const mode = pro && chat
  const galleryEpoch = useRef(0)
  useDrafts(draft.prompt, auto)
  function notify(message: string) {
    setNotice(message)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3600)
  }
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    prefs.set(storageKeys.theme, dark ? 'dark' : 'light')
  }, [dark])
  async function refreshGallery() {
    const version = galleryEpoch.current
    const rows = await readGallery()
    if (version === galleryEpoch.current)
      setItems((prev) => [...prev, ...rows.filter((r) => !prev.some((v) => v.id === r.id))])
  }
  useEffect(() => {
    void refreshGallery().catch(() => setStorageIssue(tr('无法读取本机作品库，请检查浏览器存储权限。')))
  }, [])
  useEffect(() => {
    if (!prefs.set(storageKeys.settings, JSON.stringify({ ...draft.settings, store: false })))
      setStorageIssue(tr('浏览器未允许本机存储，设置不会保留。'))
  }, [draft.settings])
  useEffect(() => {
    writeLocal('advanced', pro)
  }, [pro])
  useEffect(() => {
    if (model) writeLocal('mainModel', model)
  }, [model])
  useEffect(() => {
    function cleanup() {
      setStorageIssue(tr('未确认临时文件已删除。上传的文件已设置为一小时到期。'))
    }
    window.addEventListener('cleanup-pending', cleanup)
    return () => {
      window.removeEventListener('cleanup-pending', cleanup)
      galleryEpoch.current++
      lockGallery()
      window.clearTimeout(noticeTimer.current)
    }
  }, [])
  useEffect(() => {
    if (!requiresPage) return
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [requiresPage])
  async function clearAll() {
    if (allPending.length) return notify(tr('请先停止或移除队列中的任务'))
    if (
      !confirm(
        demo
          ? tr('清除这个浏览器中的所有演示作品、模板和偏好？此操作无法撤销。')
          : tr(
              '将删除此浏览器的偏好、旧版密钥、模板、预算、历史及全部作品，包括加密作品。此操作无法撤销，请先备份。确定清除？',
            ),
      )
    )
      return
    try {
      await clearGallery()
      for (const k of Object.keys(localStorage))
        if (k.startsWith(galleryDatabase + ':') || k.startsWith(projectName + ':') || k.startsWith('zj:'))
          localStorage.removeItem(k)
      writeLocal('purge', crypto.randomUUID())
      window.location.reload()
    } catch {
      alert(tr('清除未完成，请检查站点存储权限。'))
    }
  }
  function change(delta: Partial<Draft>) {
    setDraft((prev) => {
      const next = { ...prev, ...delta }
      if (delta.settings) next.settings = constrain(delta.settings)
      if (delta.images || delta.references) {
        const before = (prev.references ?? prev.images)[0],
          after = (next.references ?? next.images)[0]
        if (before && before !== after) {
          next.strictMask = false
        }
        if (before !== after || (next.previous_request_id && after)) {
          next.encrypted_edit_state = undefined
          next.previous_request_id = undefined
          next.settings = { ...next.settings, store: false }
        }
      }
      return next
    })
    if (delta.images && !delta.images.length && !delta.references?.length) parent(undefined)
    setFailure('')
  }
  function focusPrompt() {
    requestAnimationFrame(() => {
      const input = document.getElementById('prompt')
      input?.focus({ preventScroll: true })
      input?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }
  function useSample(i: number) {
    setSample(i)
    setSelected(undefined)
    setExpanded(false)
    setLibrary(false)
    change({ prompt: samples[i].prompt })
    focusPrompt()
  }
  function choose(id?: string) {
    setSelected(id)
    setLibrary(false)
    setFailure('')
  }
  function visit(lib: boolean) {
    setLibrary(lib)
    window.scrollTo({ top: 0 })
  }
  function setMode(enable: boolean) {
    if (enable === pro) return
    if (chatPending) return notify(tr('请先等待对话任务完成'))
    if (
      !enable &&
      (draft.previous_request_id ||
        draft.encrypted_edit_state ||
        draft.mask ||
        draft.settings.store ||
        draft.references?.some((v) => typeof v === 'string')) &&
      !confirm(tr('切换到普通模式会退出连续编辑，并移除遮罩和远程引用。继续？'))
    )
      return
    if (!enable) {
      setChat(false)
      parent(undefined)
      setTurns([])
      setDraft((d) => ({
        prompt: d.prompt,
        images: d.images,
        roles: d.roles?.filter((_, i) => typeof d.references?.[i] !== 'string'),
        markup: typeof d.references?.[0] === 'string' ? undefined : d.markup,
        settings: {
          ...d.settings,
          store: false,
          moderation: 'auto',
          safety_identifier: '',
          svg_effort: '',
          stream: false,
          partial_images: 0,
        },
      }))
    }
    setPro(enable)
  }
  function toggleChat(enable: boolean) {
    if (enable === chat) return
    if (
      enable &&
      (draft.markup || draft.previous_request_id || draft.encrypted_edit_state || draft.settings.store) &&
      !confirm(tr('对话模式会移除标注、退出续编并关闭云端保存。继续？'))
    )
      return
    if (chatPending) return notify(tr('请等待当前对话完成'))
    setChat(enable)
    parent(undefined)
    setDraft((d) => ({
      prompt: d.prompt,
      images: d.images,
      references: d.references,
      roles: d.roles,
      mask: d.mask,
      strictMask: d.strictMask,
      settings: { ...d.settings, n: 1, store: false, stream: false, partial_images: 0 },
    }))
  }
  function addFromLibrary(files: File[]) {
    const cap = draft.encrypted_edit_state ? 2 : 16
    if (draft.previous_request_id) return notify(tr('请先退出云端续编'))
    if (files.length + (draft.references ?? draft.images).length > cap)
      return notify(tr('最多添加 ') + cap + tr(' 张图片'))
    change({
      images: [...draft.images, ...files],
      references: [...(draft.references ?? draft.images), ...files],
    })
    visit(false)
    setExpanded(false)
    focusPrompt()
  }
  function edit(a: Artwork, reference: boolean) {
    if (!open && pro && reference && (a.editState || (a.meta?.stored && a.meta.requestId))) {
      setSource(a)
      show('continue')
      return
    }
    void beginEdit(a, reference ? '普通' : '复用')
  }
  async function beginEdit(a: Artwork, kind: '复用' | '普通' | '本地' | '云端') {
    if (kind === '本地' || kind === '云端') {
      if (a.originProject !== account?.scope) return alert(tr('站点项目与生成作品时不同，请使用普通编辑。'))
    }
    show(undefined)
    setSource(undefined)
    setChat(false)
    const settings = constrain({ ...defaults, ...a.settings, store: false })
    const file = new File([a.blob], a.id + '.' + a.settings.output_format, { type: a.blob.type })
    parent(kind === '复用' ? undefined : a.id)
    if (settings.moderation === 'low' || settings.safety_identifier || settings.svg_effort) setPro(true)
    if (kind === '复用') {
      if (a.mask || a.references?.some((r) => typeof r === 'string') || a.settings.moderation === 'low')
        setPro(true)
      setDraft({
        prompt: a.prompt,
        settings,
        images: a.images || [],
        references: a.references,
        roles: a.roles,
        mask: a.mask,
        markup: a.markup,
        strictMask: !!a.mask && a.strictMask,
      })
      notify(
        a.edited && !a.images?.length && !a.references?.length
          ? tr('已复用参数，请重新添加参考图')
          : tr('已复用提示词和参数'),
      )
    } else {
      settings.n = 1
      if (kind !== '普通') {
        settings.stream = false
        settings.partial_images = 0
      }
      settings.store = kind === '云端'
      setDraft({
        images: kind === '云端' ? [] : [file],
        settings,
        prompt: '',
        previous_request_id: kind === '云端' ? a.meta?.requestId : undefined,
        encrypted_edit_state: kind === '本地' ? a.editState : undefined,
      })
      notify(tr('请描述这次要修改的内容'))
    }
    setExpanded(false)
    choose(a.id)
    focusPrompt()
  }
  async function complete(job: Job, response: Result, ticket?: Ticket) {
    const version = galleryEpoch.current
    const d = job.draft,
      created = Date.now(),
      settings = d.settings,
      results: Artwork[] = []
    let failed = response.failed
    const expected = settings.n - (ticket?.omitted?.length ?? 0)
    for (const [i, original] of response.files.entries()) {
      if (ticket?.omitted?.includes(job.id + '-' + i)) continue
      try {
        let blob = await staticImage(original)
        let strict = false
        if (d.strictMask && d.mask && d.images[0])
          try {
            blob = await preserveOutside(d.images[0], d.mask, original)
            strict = true
          } catch {
            setStorageIssue(tr('输出尺寸或格式不匹配，无法合成未选区域。已保留 API 原图。'))
          }
        results.push({
          id: ticket ? job.id + '-' + i : crypto.randomUUID(),
          created: created - i,
          prompt: d.prompt.trim(),
          settings,
          edited: !!(
            job.edited ||
            d.images.length ||
            d.references?.length ||
            d.previous_request_id ||
            job.parentId
          ),
          blob,
          rawSvg: original.type === 'image/svg+xml' ? original : undefined,
          starred: false,
          batchCost: response.cost,
          batchId: job.id,
          durationMs: created - (job.started ?? created),
          parentId: job.parentId,
          meta: response.meta,
          originProject: job.scope,
          editState: strict ? undefined : response.states[i],
          images: d.images,
          references: d.references,
          roles: d.roles,
          markup: d.markup,
          mask: d.mask,
          strictMask: strict,
        })
      } catch {
        failed++
      }
    }
    if (version !== galleryEpoch.current) return []
    if (!results.length) throw new Error(tr('未取得可显示的成图，请先核对用量。'))
    setItems((prev) => [...results, ...prev.filter((item) => !results.some((a) => a.id === item.id))])
    setSelected(results[0].id)
    if (job.restored && !library && !document.querySelector('dialog[open]'))
      requestAnimationFrame(() => viewer.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
    if (job.conversation && !job.restored) {
      const item = results[0]
      setTurns((prev) => [
        ...prev.map((t) => ({ ...t, image: undefined })),
        { role: 'user', text: d.prompt },
        {
          role: 'assistant',
          text: response.meta.text || '',
          image: isRaster(item.blob) ? item.blob : undefined,
          id: item.id,
        },
      ])
      setDraft((prev) => ({
        ...prev,
        prompt: prev.prompt === d.prompt ? '' : prev.prompt,
        images: [],
        references: undefined,
        roles: undefined,
        mask: undefined,
        strictMask: false,
      }))
    }
    await saveResults(results, version, ticket, failed === response.failed)
    if (failed || results.length < expected)
      notify(
        tr('本批保留 ') +
          results.length +
          tr(' 张，另有 ') +
          Math.max(failed, expected - results.length) +
          tr(' 张未返回或无法读取。'),
      )
    return results.map((a) => a.id)
  }
  async function saveResults(results: Artwork[], version: number, ticket?: Ticket, complete = true) {
    if (keep && savePreference.current) {
      try {
        const completeTicket = complete ? ticket : undefined
        const thumbs = await saveGallery(results, false, completeTicket)
        if (completeTicket) {
          void acknowledge(completeTicket)
          if (version === galleryEpoch.current)
            notify(tr('后台生成完成，已将 {0} 张图片保存到作品库。', results.length))
        }
        if (version === galleryEpoch.current)
          setItems((prev) => prev.map((a) => (thumbs.has(a.id) ? { ...a, ...thumbs.get(a.id) } : a)))
      } catch {
        if (ticket) {
          // Another tab may already have committed these deterministic IDs.
          const record = await readTicket(ticket.id).catch(() => undefined)
          if (
            record?.saved ||
            (!record &&
              (await readGallery()
                .then((rows) => results.every((r) => rows.some((a) => a.id === r.id)))
                .catch(() => false)))
          )
            return
        }
        setUnsaved((prev) => [...prev, ...results.map((r) => r.id)])
        setStorageIssue(
          ticket
            ? tr('暂未写入作品库。请先下载原图，释放空间或解锁作品库后，在提交 24 小时内返回取回。')
            : tr('作品只在本页保留，请下载原图，检查存储空间或解锁作品库。'),
        )
      }
    } else {
      setUnsaved((prev) => [...prev, ...results.map((r) => r.id)])
      if (ticket) notify(tr('本机保存已关闭。请及时下载，临时结果在提交 24 小时后到期。'))
    }
  }
  async function preview(render: DemoProps['previewSample']) {
    if (previewLock.current) return
    previewLock.current = true
    setPreviewing(true)
    const version = galleryEpoch.current
    try {
      const item = await render(art, draft.settings)
      if (version !== galleryEpoch.current) return
      setItems((prev) => [item, ...prev])
      choose(item.id)
      requestAnimationFrame(() => viewer.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
      await saveResults([item], version)
    } catch {
      notify(tr('无法预览示例图，请缩小尺寸或重新加载页面。'))
    } finally {
      previewLock.current = false
      setPreviewing(false)
    }
  }
  async function submit(drafts: Draft[], series = false) {
    if (!account?.ready) {
      notify(tr('请站点管理员完成后端密钥配置。'))
      return false
    }
    if (
      open &&
      drafts.some(
        (d) =>
          d.settings.n !== 1 ||
          d.settings.store ||
          d.settings.moderation === 'low' ||
          d.settings.svg_model ||
          d.previous_request_id ||
          d.encrypted_edit_state ||
          d.references?.some((r) => typeof r === 'string' && !r.startsWith('data:')),
      )
    ) {
      notify(tr('公开站点限单张、标准审核及本地图片，不支持存储续编或自选 SVG 模型。'))
      return false
    }
    const history = turns.slice(-12).map((t) => ({ role: t.role, text: t.text, image: t.image }))
    const parentForJob = mode && action !== 'generate' ? turns.at(-1)?.id : parentId
    const ok = await q.enqueue(
      drafts,
      parentForJob,
      mode ? { history, action, mainModel: model } : undefined,
      series,
    )
    if (ok) {
      if (draft.settings.store)
        setDraft((prev) => ({ ...prev, settings: { ...prev.settings, store: false } }))
      if (series || q.paused) show('tasks')
      else if (!allPending.length)
        requestAnimationFrame(() =>
          viewer.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
        )
      else notify(tr('已加入队列'))
    }
    return ok
  }
  function generateNow() {
    if (demo) return void preview(session.previewSample)
    if (!draft.prompt.trim()) {
      notify(tr('请先输入提示词'))
      focusPrompt()
      return
    }
    void submit([draft])
  }
  function openWork(id: string) {
    show(undefined)
    setSelected(id)
    setExpanded(true)
  }

  async function star(a: Artwork) {
    const next = { ...a, starred: !a.starred }
    if (!unsaved.includes(a.id)) {
      try {
        await labelGallery([next])
      } catch {
        return notify(tr('收藏失败，请检查存储空间'))
      }
    }
    setItems((prev) => prev.map((item) => (item.id === a.id ? next : item)))
  }
  async function remove(a: Artwork) {
    try {
      await removeWorks([a], unsaved)
    } catch {
      setDeleting(undefined)
      notify(tr('删除失败，请检查存储权限'))
      return
    }
    setItems((prev) => prev.filter((item) => item.id !== a.id))
    if (a.id === selected) {
      setSelected(undefined)
      setExpanded(false)
    }
    setDeleting(undefined)
  }
  const total = current ? items.length : samples.length
  const position = current ? items.findIndex((a) => a.id === current.id) : sample
  function step(direction: number) {
    const next = (position + direction + total) % total
    if (current) setSelected(items[next].id)
    else setSample(next)
  }
  function favorite(a: Artwork) {
    return (
      <button
        className={'icon' + (a.starred ? ' liked' : '')}
        aria-label={a.starred ? tr('取消收藏') : tr('收藏')}
        title={a.starred ? tr('取消收藏') : tr('收藏')}
        onClick={() => void star(a)}
      >
        <Heart fill={a.starred ? 'currentColor' : 'none'} />
      </button>
    )
  }
  function actions(item: Artwork) {
    return (
      <div className="row wrap actions">
        {favorite(item)}
        <button
          className="icon danger"
          title={tr('删除')}
          aria-label={tr('删除作品')}
          onClick={() => setDeleting(item)}
        >
          <Trash2 />
        </button>
        <button className="secondary" disabled={busy} onClick={() => edit(item, false)}>
          <RotateCcw />
          {tr('复用参数')}
        </button>
        {isRaster(item.blob) && (
          <button className="secondary" disabled={busy} onClick={() => edit(item, true)}>
            <PenLine />
            {tr('继续编辑')}
          </button>
        )}
        <SaveActions item={item} />
      </div>
    )
  }
  const readDimensions: ReactEventHandler<HTMLImageElement> = ({ currentTarget: image }) => {
    if (!current || current.settings.output_format === 'svg' || !image.naturalWidth || !image.naturalHeight)
      return
    const size = image.naturalWidth + 'x' + image.naturalHeight
    setMeasured((prev) => (prev?.id === current.id && prev.size === size ? prev : { id: current.id, size }))
  }
  const metadata = current && (
    <span className="muted" aria-live="polite">
      {unsaved.includes(current.id)
        ? isTemporaryResult(current)
          ? tr('未保存') + ' · '
          : tr('仅本页 · ')
        : ''}
      {imageInfo(current, measured?.id === current.id ? measured.size : undefined)}
      {current.batchCost !== undefined ? tr(' · 本批约 ') + dollars(current.batchCost) : ''}
    </span>
  )
  const showJobTools = pro || allPending.length > 0 || q.paused || q.jobs.some((j) => j.resumable)
  const useButton = (
    <button className="use" onClick={() => useSample(sample)}>
      <ArrowUpLeft />
      {tr('使用提示词')}
    </button>
  )
  return (
    <>
      <header className="topBar">
        <div className="container head">
          <button
            className="brand"
            aria-label={projectName + tr(' 首页')}
            onClick={() => {
              visit(false)
              choose()
            }}
          >
            <img src="/logo.svg" width={36} height={36} alt="" />
            <strong>{projectName}</strong>
          </button>
          <nav>
            <button aria-pressed={!library} onClick={() => visit(false)}>
              <WandSparkles />
              {tr('创作台')}
            </button>
            <button aria-pressed={library} onClick={() => visit(true)}>
              <LayoutGrid />
              {tr('作品库')}
            </button>
          </nav>
          <div className="headActions row">
            <div className="wk-modes">
              <button aria-pressed={!pro} aria-label={tr('普通模式')} onClick={() => setMode(false)}>
                {tr('普通')}
              </button>
              <button aria-pressed={pro} aria-label={tr('高级模式')} onClick={() => setMode(true)}>
                {tr('高级')}
              </button>
            </div>
            <button
              className="keyButton"
              onClick={() => setSettingsOpen(true)}
              title={demo ? tr('设置') : tr('访问与设置')}
              aria-label={demo ? tr('设置') : tr('访问与设置')}
            >
              <Settings2 />
              <span>{tr('设置')}</span>
            </button>
            <span className="vline" />
            <button
              className="icon theme"
              aria-label={dark ? tr('浅色模式') : tr('深色模式')}
              title={dark ? tr('浅色模式') : tr('深色模式')}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
          </div>
        </div>
      </header>
      {demo
        ? session.banner
        : !account?.ready && (
            <aside className="oldOrigin">{tr('站点尚未配置服务端密钥，暂时无法生成图片。')}</aside>
          )}
      {!demo && (previousSite || location.hostname === 'gpt-image-webui-ailoha.vercel.app') && (
        <aside className="oldOrigin">
          {tr('旧网址的作品仅保留在本机。请在作品库中备份后前往')}
          <a href="https://gpt-image.ailoha.com" rel="noreferrer">
            {tr('新网址')}
          </a>
          {tr('恢复。')}
        </aside>
      )}
      {!demo && legacy && (
        <aside className="oldOrigin">
          {tr('检测到旧版保存在此浏览器的密钥，新版不会读取或使用它。 ')}
          <button className="link" onClick={removeLegacy}>
            {tr('移除旧密钥')}
          </button>
        </aside>
      )}
      {storageIssue && (
        <div role="alert" className="container alert">
          {storageIssue}
          <button className="icon" aria-label={tr('关闭提醒')} onClick={() => setStorageIssue('')}>
            <X />
          </button>
        </div>
      )}
      <main className="container">
        {!demo && !library && showJobTools && (
          <div className="row between wrap wk-bar">
            {pro && (
              <div className="wk-tabs">
                <button aria-pressed={!chat} onClick={() => toggleChat(false)}>
                  {tr('专业生图')}
                </button>
                <button aria-pressed={chat} onClick={() => toggleChat(true)}>
                  <MessageCircle />
                  {tr('对话创作')}
                </button>
              </div>
            )}
            <div className="row wrap">
              {pro && !mode && (
                <button className="link" onClick={() => show('series')}>
                  <Layers />
                  {tr('批量创作')}
                </button>
              )}
              <button className="link" onClick={() => show('tasks')}>
                <ListChecks />
                {tr('任务队列 ')}
                {allPending.length || ''}
                {q.paused ? tr(' · 暂停') : ''}
              </button>
              <button className="link" onClick={() => show('usage')}>
                <ChartColumn />
                {tr('用量与预算')}
              </button>
            </div>
          </div>
        )}

        <div className="workspace" hidden={library}>
          <Composer
            demo={demo}
            previewing={previewing}
            publicSite={open}
            background={background}
            busy={!!chatPending}
            pro={pro}
            chat={mode}
            queued={!!allPending.length && !mode}
            tools={
              <button
                type="button"
                className="link"
                aria-label={tr('提示词工具')}
                onClick={() => show('prompts')}
              >
                <NotebookPen />
                {tr('工具')}
              </button>
            }
            pickReferences={() => visit(true)}
            footer={
              mode ? (
                <div className="wk-chat">
                  <div className="row between wrap">
                    <button className="link" onClick={() => show('conversation')}>
                      {tr('对话记录 · ')}
                      {turns.length / 2}
                      {tr(' 轮')}
                    </button>
                    <button
                      className="link muted"
                      onClick={() => {
                        setTurns([])
                        parent(undefined)
                      }}
                    >
                      {tr('新对话')}
                    </button>
                  </div>
                  <div className="wk-fields">
                    <ModelField model={model} set={setModel} />
                    <Select
                      label={tr('对话操作')}
                      value={action}
                      change={setAction}
                      options={[
                        ['auto', tr('自动')],
                        ['generate', tr('生成新图')],
                        ['edit', tr('编辑图片')],
                      ]}
                    />
                  </div>
                  <small className="muted">
                    {tr('主模型另计费。发送最近 6 轮文字，编辑时附上一张可用位图。仅本页保留对话。')}
                  </small>
                </div>
              ) : draft.encrypted_edit_state || draft.previous_request_id ? (
                <div className="wk-chat">
                  <b>{draft.encrypted_edit_state ? tr('本地状态续编') : tr('云端请求续编')}</b>
                  <small>
                    {tr('额外上下文会产生输入费用。')}
                    {draft.previous_request_id
                      ? tr('整组记录从首次保存起 30 天失效。')
                      : tr('保持首张图片不变。')}
                  </small>
                  <button
                    className="link"
                    onClick={() => {
                      parent(undefined)
                      change({
                        previous_request_id: undefined,
                        encrypted_edit_state: undefined,
                        settings: { ...draft.settings, store: false },
                      })
                    }}
                  >
                    {tr('退出续编')}
                  </button>
                </div>
              ) : null
            }
            active={!library}
            draft={draft}
            change={change}
            notify={notify}
            inspiration={() =>
              useSample((sample + 1 + Math.floor(Math.random() * (samples.length - 1))) % samples.length)
            }
            run={generateNow}
            stop={() => {
              const job = allPending.find((j) => j.conversation)
              if (job) q.stop(job.id)
            }}
          />
          <section ref={viewer} className="card viewer" aria-label={tr('图像预览')}>
            <div className="row between sectionhead">
              <h2>
                {busy || current ? (
                  <>
                    <Images />
                    {demo ? tr('示例预览') : tr('生成结果')}
                  </>
                ) : (
                  <>
                    <Lightbulb />
                    {tr('灵感画廊')}
                  </>
                )}
              </h2>
              {!busy && (
                <div className="row pager">
                  {current ? (
                    <button className="link" onClick={() => choose()}>
                      <Lightbulb />
                      {tr('灵感画廊')}
                    </button>
                  ) : (
                    items.length > 0 && (
                      <button className="link" onClick={() => choose(items[0].id)}>
                        {tr('回到作品')}
                      </button>
                    )
                  )}
                  {total > 1 && (
                    <>
                      <button className="icon" aria-label={tr('上一张')} onClick={() => step(-1)}>
                        <ChevronLeft />
                      </button>
                      <span>
                        {position + 1} <b>/</b> {total}
                      </span>
                      <button className="icon" aria-label={tr('下一张')} onClick={() => step(1)}>
                        <ChevronRight />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            {failure && (
              <div className="alert" role="alert">
                <CircleAlert />
                <div className="wk-pre">
                  {failure.split('\n')[0]}
                  {failure.includes('\n') && (
                    <details>
                      <summary>{tr('错误详情')}</summary>
                      {failure.split('\n').slice(1).join('\n')}
                      <br />
                      <button
                        className="link"
                        onClick={() =>
                          navigator.clipboard
                            .writeText(failure)
                            .then(() => notify(tr('已复制')))
                            .catch(() => notify(tr('请手动复制')))
                        }
                      >
                        {tr('复制详情')}
                      </button>
                    </details>
                  )}
                </div>
                <button className="icon" aria-label={tr('关闭错误')} onClick={() => setFailure('')}>
                  <X />
                </button>
              </div>
            )}
            {busy ? (
              <Waiting
                key={running.id}
                job={running}
                remaining={allPending.some(
                  (j) => j.id !== running.id && j.remote !== 'accepted' && j.remote !== 'receiving',
                )}
                stop={() => q.stop(running.id)}
              />
            ) : (
              <>
                <div className={'stage' + (current ? ' output' : ' sample')}>
                  <button className="enlarge" aria-label={tr('放大图像')} onClick={() => setExpanded(true)}>
                    <Picture
                      key={current?.id || art.url}
                      src={current?.blob || art.url}
                      alt={
                        current ? (demo ? current.title || tr('示例预览') : tr('生成的图像')) : art.title
                      }
                      onLoad={readDimensions}
                    />
                    <span className="expandIcon">
                      <Expand />
                    </span>
                  </button>
                  {!current && (
                    <div className="caption">
                      <div>
                        <h1>{art.title}</h1>
                        <p>{art.prompt}</p>
                      </div>
                      {useButton}
                    </div>
                  )}
                </div>
                {current && (
                  <div className="resultbar row between wrap">
                    {metadata}
                    {actions(current)}
                  </div>
                )}
                {!current ? (
                  <div className="strip">
                    {samples.map((item, index) => (
                      <button
                        key={item.url}
                        aria-label={item.title}
                        title={item.title}
                        aria-pressed={index === sample}
                        onClick={() => setSample(index)}
                      >
                        <img alt="" src={item.url.replace('.webp', '-sm.webp')} />
                      </button>
                    ))}
                  </div>
                ) : (
                  items.length > 1 && (
                    <div className="strip generated">
                      {items.map((item, i) => (
                        <button
                          aria-label={tr('作品 ') + (i + 1)}
                          key={item.id}
                          aria-pressed={current.id === item.id}
                          onClick={() => choose(item.id)}
                        >
                          <Picture lazy src={item.thumb || item.blob} />
                        </button>
                      ))}
                    </div>
                  )
                )}
              </>
            )}
          </section>
        </div>

        {library && (
          <Library
            background={background}
            items={items}
            setItems={setItems}
            keep={keep}
            setKeep={setKeep}
            unsaved={unsaved}
            notify={notify}
            open={openWork}
            onUse={addFromLibrary}
            onHome={() => visit(false)}
            advanced={pro}
          />
        )}
      </main>
      <Suspense fallback={<div className="toast">{tr('载入中…')}</div>}>
        {expanded && (!selected || current) && (
          <Viewer
            item={current}
            items={items}
            sample={art}
            onClose={() => setExpanded(false)}
            onSelect={setSelected}
            step={step}
            actions={current ? actions(current) : useButton}
            advanced={pro}
            notify={notify}
          />
        )}
        {panel === 'usage' && (
          <Usage
            rows={q.rows}
            limits={q.limits}
            save={q.saveLimits}
            clear={q.wipe}
            close={() => show(undefined)}
          />
        )}
        {panel === 'prompts' && (
          <Prompts
            demo={demo}
            publicSite={open}
            draft={draft}
            apply={(prompt, s) => {
              if (s && (s.moderation === 'low' || s.svg_effort)) setPro(true)
              change({ prompt, ...(s && !mode ? { settings: { ...s, store: false } } : {}) })
              show(undefined)
              focusPrompt()
            }}
            close={() => show(undefined)}
            model={model}
            setModel={setModel}
            log={q.logText}
            auto={auto}
            toggle={(v) => {
              writeLocal('autosave', v)
              setAuto(v)
            }}
            pro={pro}
            blocked={checkLimits(q.limits, q.rows, 0, 1).blocked}
            limitsEnabled={!!(q.limits.amount || q.limits.monthly || q.limits.daily || q.limits.confirm)}
          />
        )}
      </Suspense>
      {panel === 'series' && (
        <Series
          background={background}
          draft={
            background
              ? { ...draft, settings: { ...draft.settings, stream: false, partial_images: 0 } }
              : draft
          }
          submit={(list) => submit(list, true)}
          close={() => show(undefined)}
        />
      )}
      {panel === 'tasks' && (
        <Tasks
          q={q}
          items={items}
          close={() => show(undefined)}
          open={openWork}
          retry={(j) => {
            void q.enqueue([j.draft], j.parentId, j.conversation, true)
          }}
        />
      )}
      {panel === 'conversation' && (
        <Modal title={tr('对话记录')} onClose={() => show(undefined)}>
          <div className="wk-stack">
            {!turns.length && <p>{tr('在创作台发送第一条指令。对话仅在当前页面保留。')}</p>}
            {turns.map((t, i) => (
              <div className="wk-record" key={i}>
                <b>{t.role === 'user' ? tr('你') : tr('助手')}</b>
                <p className="wk-pre">{t.text}</p>
                {items.some((a) => a.id === t.id) && (
                  <button className="wk-result" onClick={() => openWork(t.id!)}>
                    <Picture src={items.find((a) => a.id === t.id)!.blob} alt={tr('查看对话作品')} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </Modal>
      )}
      {panel === 'continue' && source && (
        <Modal title={tr('选择编辑方式')} onClose={() => show(undefined)}>
          <div className="wk-stack">
            <button className="secondary" onClick={() => beginEdit(source, '普通')}>
              {tr('普通编辑')}
            </button>
            {source.editState && (
              <>
                <button className="primary" onClick={() => beginEdit(source, '本地')}>
                  {tr('本地状态续编')}
                </button>
                <p className="muted">
                  {tr('将上一轮原图与配对状态原样发送，保持同一项目。单张位图、无标注和流式预览。')}
                </p>
              </>
            )}
            {source.meta?.stored && (
              <>
                <button className="primary" onClick={() => beginEdit(source, '云端')}>
                  {tr('云端请求续编')}
                </button>
                <p className="muted">
                  {tr(
                    '引用同项目的上一次请求，需开通存储。续编默认请求保存，整组编号自首次保存起 30 天到期。',
                  )}
                </p>
              </>
            )}
          </div>
        </Modal>
      )}
      {deleting && (
        <Modal title={tr('删除这张作品？')} onClose={() => setDeleting(undefined)}>
          <p className="muted">{tr('图像和对应的生成记录将一并删除，无法恢复。')}</p>
          <div className="row end">
            <button className="secondary" onClick={() => setDeleting(undefined)}>
              {tr('取消')}
            </button>
            <button className="primary remove" onClick={() => void remove(deleting)}>
              {tr('确认删除')}
            </button>
          </div>
        </Modal>
      )}
      {settingsOpen &&
        (demo ? (
          <Modal title={tr('设置')} onClose={() => setSettingsOpen(false)}>
            <div className="wk-stack">
              <div className="row between">
                <span>{tr('界面语言')}</span>
                <LanguagePicker />
              </div>
              <p className="muted">{tr('演示作品和偏好只保存在此浏览器中。')}</p>
              <button className="link danger" onClick={clearAll}>
                {tr('清除本站所有本地数据')}
              </button>
            </div>
          </Modal>
        ) : (
          <AccountSettings
            {...session}
            background={background}
            awake={awake}
            setBackground={(v) => {
              setBackground(v)
              writeLocal('background', v)
            }}
            setAwake={(v) => {
              setAwake(v)
              writeLocal('awake', v)
            }}
            pending={!!allPending.length}
            clearAll={clearAll}
            close={() => setSettingsOpen(false)}
          />
        ))}
      {notice && (
        <div role="status" className="toast" onClick={() => setNotice('')}>
          <Check />
          {notice}
        </div>
      )}
    </>
  )
}
