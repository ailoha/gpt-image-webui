import { useEffect, useRef, useState, type ReactEventHandler } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUpLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Download,
  Expand,
  Heart,
  Images,
  KeyRound,
  LayoutGrid,
  Lightbulb,
  LoaderCircle,
  LockKeyhole,
  Moon,
  PenLine,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  Trash2,
  WandSparkles,
  X,
  HardDrive,
  ImagePlus,
} from 'lucide-react'
import './styles.css'
import { generate, validate } from './api'
import {
  readGallery,
  updateGallery,
  dollars,
  download,
  isRaster,
  prefs,
  restoreSettings,
  samples,
  staticImage,
  type Artwork,
} from './studio'
import { Composer, type Draft } from './Composer'
import Keys from './Keys'
import { Modal, Picture } from './ui'
import { previousSite, projectName, storageKeys } from './storage'
import { VAULT } from './vault'

function elapsed(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
function Waiting({ preview }: { preview?: Blob }) {
  const [time, setTime] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = setInterval(() => setTime(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="waiting">
      {preview ? (
        <Picture src={preview} alt="生成中的预览" />
      ) : (
        <div className="orb">
          <Sparkles />
        </div>
      )}
      <h3>
        <LoaderCircle className="spin" />
        {preview ? '正在细化预览' : '正在生成图像'} · {elapsed(time)}
      </h3>
      <p>复杂画面可能需要几分钟，请保持页面打开。</p>
    </div>
  )
}

function imageInfo(item: Artwork, measured?: string) {
  const { output_format, size } = item.settings
  if (output_format === 'svg') return 'SVG · 矢量图'
  const format = output_format.toUpperCase()
  if (!measured) return format
  const actual = measured.replace('x', ' × ')
  const label = output_format === 'gif' ? '每帧 ' : ''
  if (size !== 'auto' && size !== measured)
    return format + ' · ' + label + '实际 ' + actual + ' · 请求 ' + size.replace('x', ' × ')
  return format + ' · ' + label + actual + ' px'
}

function App() {
  const [library, setLibrary] = useState(false)
  const [dark, setDark] = useState(() => prefs.get(storageKeys.theme) === 'dark')
  const [key, setKey] = useState('')
  const [keyOpen, setKeyOpen] = useState(false)
  const [locked, setLocked] = useState(() => !!prefs.get(VAULT))
  const [draft, setDraft] = useState<Draft>(() => ({ prompt: '', settings: restoreSettings(), images: [] }))
  const [sample, setSample] = useState(0)
  const [items, setItems] = useState<Artwork[]>([])
  const [selected, setSelected] = useState<string>()
  const [measured, setMeasured] = useState<{ id: string; size: string }>()
  const [expanded, setExpanded] = useState(false)
  const [deleting, setDeleting] = useState<Artwork>()
  const [preview, setPreview] = useState<Blob>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')
  const [storageIssue, setStorageIssue] = useState('')
  const [term, setTerm] = useState('')
  const [stars, setStars] = useState(false)
  const [keep, setKeep] = useState(() => prefs.get(storageKeys.keep) !== 'off')
  const [unsaved, setUnsaved] = useState<string[]>([])
  const noticeTimer = useRef<number | undefined>(undefined)
  const request = useRef<AbortController | null>(null)
  const viewer = useRef<HTMLElement>(null)
  const current = items.find((a) => a.id === selected)
  const art = samples[sample]
  const gallery = items.filter(
    (a) => (!stars || a.starred) && a.prompt.toLowerCase().includes(term.trim().toLowerCase()),
  )

  function notify(message: string) {
    window.clearTimeout(noticeTimer.current)
    setNotice(message)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3500)
  }
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    prefs.set(storageKeys.theme, dark ? 'dark' : 'light')
  }, [dark])
  useEffect(() => {
    readGallery()
      .then((rows) =>
        setItems((prev) => [...prev, ...rows.filter((row) => !prev.some((a) => a.id === row.id))]),
      )
      .catch(() => setStorageIssue('无法读取本机作品库，请检查浏览器存储权限。'))
    function storage(event: StorageEvent) {
      if (event.key === VAULT || event.key === null) {
        setKey('')
        setLocked(!!prefs.get(VAULT))
        setKeyOpen(false)
      }
    }
    window.addEventListener('storage', storage)
    return () => window.removeEventListener('storage', storage)
  }, [])
  useEffect(() => {
    if (!prefs.set(storageKeys.settings, JSON.stringify(draft.settings)))
      setStorageIssue('浏览器未允许本机存储，设置不会保留。')
  }, [draft.settings])
  function change(delta: Partial<Draft>) {
    setDraft((prev) => ({ ...prev, ...delta }))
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
    if (busy) return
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
  function edit(item: Artwork, reference: boolean) {
    if (busy) return
    const file = new File([item.blob], item.id + '.' + item.settings.output_format, {
      type: item.blob.type,
    })
    change(
      reference
        ? { images: [file], markup: undefined, prompt: '', settings: { ...item.settings, n: 1 } }
        : { images: [], markup: undefined, prompt: item.prompt, settings: item.settings },
    )
    setExpanded(false)
    choose(item.id)
    focusPrompt()
    notify(
      reference
        ? '已设为参考图，请描述要修改的内容'
        : item.edited
          ? '已复用提示词和参数，请重新添加所需的参考图'
          : '已复用提示词和参数',
    )
  }
  function visit(lib: boolean) {
    setLibrary(lib)
    window.scrollTo({ top: 0 })
  }
  async function generateNow() {
    if (request.current || busy) return
    const { settings, prompt, images, markup } = draft
    const error = validate(settings, prompt, images, markup)
    if (error) {
      notify(error)
      if (!prompt.trim()) focusPrompt()
      return
    }
    if (!key) {
      setKeyOpen(true)
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setFailure('')
    setPreview(undefined)
    requestAnimationFrame(() => viewer.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
    try {
      const response = await generate({
        settings,
        prompt,
        key,
        images,
        markup,
        signal: controller.signal,
        onPreview: setPreview,
      })
      const created = Date.now()
      const results: Artwork[] = await Promise.all(
        response.files.map(async (blob, i) => ({
          id: crypto.randomUUID(),
          created: created - i,
          prompt: prompt.trim(),
          settings,
          edited: !!images.length,
          blob: await staticImage(blob),
          starred: false,
          batchCost: response.cost,
        })),
      )
      setItems((prev) => [...results, ...prev])
      setSelected(results[0].id)
      if (keep) {
        try {
          await updateGallery((store) => {
            for (const item of results) store.put(item)
          })
        } catch {
          setUnsaved((prev) => [...prev, ...results.map((a) => a.id)])
          setStorageIssue('作品保存失败，请先下载原图，再检查本机存储空间。')
        }
      } else setUnsaved((prev) => [...prev, ...results.map((a) => a.id)])
      if (results.length < settings.n) notify('本次仅返回 ' + results.length + ' 张图像')
    } catch (e) {
      setFailure(
        controller.signal.aborted
          ? '已停止等待。OpenAI 可能仍会完成请求并计费。'
          : (e as Error).message || '生成失败，请稍后重试。',
      )
    } finally {
      request.current = null
      setBusy(false)
      setPreview(undefined)
    }
  }
  async function star(a: Artwork) {
    const next = { ...a, starred: !a.starred }
    if (!unsaved.includes(a.id)) {
      try {
        await updateGallery((store) => store.put(next))
      } catch {
        return notify('收藏失败，请检查存储空间')
      }
    }
    setItems((prev) => prev.map((item) => (item.id === a.id ? next : item)))
  }
  async function remove(a: Artwork) {
    if (!unsaved.includes(a.id)) {
      try {
        await updateGallery((store) => store.delete(a.id))
      } catch {
        setDeleting(undefined)
        notify('删除失败，请检查存储权限')
        return
      }
    }
    setItems((prev) => prev.filter((item) => item.id !== a.id))
    if (a.id === selected) {
      setSelected(undefined)
      setExpanded(false)
    }
    setDeleting(undefined)
  }
  const total = current ? items.length : samples.length
  const position = current ? items.indexOf(current) : sample
  function step(direction: number) {
    const next = (position + direction + total) % total
    if (current) setSelected(items[next].id)
    else setSample(next)
  }
  function favorite(a: Artwork) {
    return (
      <button
        className={'icon' + (a.starred ? ' liked' : '')}
        aria-label={a.starred ? '取消收藏' : '收藏'}
        title={a.starred ? '取消收藏' : '收藏'}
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
          title="删除"
          aria-label="删除作品"
          onClick={() => setDeleting(item)}
        >
          <Trash2 />
        </button>
        <button className="secondary" disabled={busy} onClick={() => edit(item, false)}>
          <RotateCcw />
          复用参数
        </button>
        {isRaster(item.blob) && (
          <button className="secondary" disabled={busy} onClick={() => edit(item, true)}>
            <PenLine />
            继续编辑
          </button>
        )}
        <button className="primary" onClick={() => download(item)}>
          <Download />
          下载
        </button>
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
      {unsaved.includes(current.id) ? '仅本页 · ' : ''}
      {imageInfo(current, measured?.id === current.id ? measured.size : undefined)}
      {current.batchCost !== undefined ? ' · 本批约 ' + dollars(current.batchCost) : ''}
    </span>
  )
  const useButton = (
    <button className="use" onClick={() => useSample(sample)}>
      <ArrowUpLeft />
      使用提示词
    </button>
  )
  const tip = key ? '管理 API Key' : locked ? '解锁 API Key' : '配置 API Key'
  return (
    <>
      <header className="topBar">
        <div className="container head">
          <button
            className="brand"
            aria-label={projectName + ' 首页'}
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
              创作台
            </button>
            <button aria-pressed={library} onClick={() => visit(true)}>
              <LayoutGrid />
              作品库
            </button>
          </nav>
          <div className="headActions row">
            <button className="keyButton" onClick={() => setKeyOpen(true)} title={tip} aria-label={tip}>
              {locked && !key ? <LockKeyhole /> : <KeyRound />}
              <span>{key ? 'API Key' : locked ? '解锁 API Key' : '配置 API Key'}</span>
              {key && <i />}
            </button>
            <span className="vline" />
            <button
              className="icon theme"
              aria-label={dark ? '浅色模式' : '深色模式'}
              title={dark ? '浅色模式' : '深色模式'}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
          </div>
        </div>
      </header>
      {previousSite && (
        <aside className="oldOrigin">
          当前为旧网址，已保存的密钥、设置和作品仍可在这里使用。
          <a href="https://gpt-image-webui-ailoha.vercel.app" target="_blank" rel="noreferrer">
            打开新网址
          </a>{' '}
          后需单独配置。
        </aside>
      )}
      {storageIssue && (
        <div role="alert" className="container alert">
          {storageIssue}
          <button className="icon" aria-label="关闭提醒" onClick={() => setStorageIssue('')}>
            <X />
          </button>
        </div>
      )}
      <main className="container">
        <div className="workspace" hidden={library}>
          <Composer
            busy={busy}
            active={!library}
            draft={draft}
            change={change}
            notify={notify}
            inspiration={() =>
              useSample((sample + 1 + Math.floor(Math.random() * (samples.length - 1))) % samples.length)
            }
            run={generateNow}
            stop={() => request.current?.abort()}
          />
          <section ref={viewer} className="card viewer" aria-label="图像预览">
            <div className="row between sectionhead">
              <h2>
                {busy || current ? (
                  <>
                    <Images />
                    生成结果
                  </>
                ) : (
                  <>
                    <Lightbulb />
                    灵感画廊
                  </>
                )}
              </h2>
              {!busy && (
                <div className="row pager">
                  {current ? (
                    <button className="link" onClick={() => choose()}>
                      <Lightbulb />
                      灵感画廊
                    </button>
                  ) : (
                    items.length > 0 && (
                      <button className="link" onClick={() => choose(items[0].id)}>
                        回到作品
                      </button>
                    )
                  )}
                  {total > 1 && (
                    <>
                      <button className="icon" aria-label="上一张" onClick={() => step(-1)}>
                        <ChevronLeft />
                      </button>
                      <span>
                        {position + 1} <b>/</b> {total}
                      </span>
                      <button className="icon" aria-label="下一张" onClick={() => step(1)}>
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
                {failure}
                <button className="icon" aria-label="关闭错误" onClick={() => setFailure('')}>
                  <X />
                </button>
              </div>
            )}
            {busy ? (
              <Waiting preview={preview} />
            ) : (
              <>
                <div className={'stage' + (current ? ' output' : ' sample')}>
                  <button className="enlarge" aria-label="放大图像" onClick={() => setExpanded(true)}>
                    <Picture
                      key={current?.id || art.url}
                      src={current?.blob || art.url}
                      alt={current ? '生成的图像' : art.title}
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
                          aria-label={'作品 ' + (i + 1)}
                          key={item.id}
                          aria-pressed={current.id === item.id}
                          onClick={() => choose(item.id)}
                        >
                          <Picture lazy src={item.blob} />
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
          <section className="library">
            <div className="row between wrap libhead">
              <h2>
                <Images />
                作品库 <small>{items.length} 张</small>
              </h2>
              <label className="row muted">
                <HardDrive />
                <input
                  type="checkbox"
                  checked={keep}
                  onChange={(e) => {
                    const next = e.target.checked
                    setKeep(next)
                    if (!prefs.set(storageKeys.keep, next ? 'on' : 'off')) notify('偏好只在本页生效')
                  }}
                />
                在本机保存新作品及提示词
              </label>
            </div>
            <p className="muted">
              仅此浏览器可见，原始参考图不会保存。
              {keep ? '清理网站数据前请下载保留重要作品。' : '新作品会在刷新或关闭后消失。'}
            </p>
            {busy && (
              <button className="link pending" onClick={() => visit(false)}>
                <LoaderCircle className="spin" />
                正在生成，返回创作台
              </button>
            )}
            {items.length > 0 && (
              <div className="row between wrap filters">
                <div className="row">
                  <button aria-pressed={!stars} onClick={() => setStars(false)}>
                    全部作品
                  </button>
                  <button aria-pressed={stars} onClick={() => setStars(true)}>
                    <Heart />
                    已收藏
                  </button>
                </div>
                <label>
                  <Search />
                  <input
                    type="search"
                    aria-label="搜索作品"
                    placeholder="搜索提示词"
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                  />
                </label>
              </div>
            )}
            {gallery.length ? (
              <div className="grid">
                {gallery.map((a) => (
                  <div className="card tile" key={a.id}>
                    <button
                      className="tileimg"
                      aria-label="查看作品"
                      onClick={() => {
                        setSelected(a.id)
                        setExpanded(true)
                      }}
                    >
                      <Picture lazy src={a.blob} alt={a.prompt} />
                    </button>
                    <div className="tiledata">
                      <p>{a.prompt}</p>
                      <div className="row">
                        <small>
                          {unsaved.includes(a.id) ? '仅本页' : new Date(a.created).toLocaleDateString()}
                        </small>
                        {favorite(a)}
                        <button className="icon" title="下载" aria-label="下载" onClick={() => download(a)}>
                          <Download />
                        </button>
                        <button
                          className="icon"
                          title="删除"
                          aria-label="删除"
                          onClick={() => setDeleting(a)}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">
                <ImagePlus />
                <h3>{items.length ? '没有匹配的作品' : '还没有作品'}</h3>
                {items.length ? (
                  <button
                    className="secondary"
                    onClick={() => {
                      setStars(false)
                      setTerm('')
                    }}
                  >
                    清除筛选
                  </button>
                ) : (
                  <button className="primary" onClick={() => visit(false)}>
                    <Sparkles />
                    开始创作
                  </button>
                )}
              </div>
            )}
          </section>
        )}
      </main>
      {expanded && (
        <Modal title={current ? '作品详情' : art.title} wide onClose={() => setExpanded(false)}>
          <div
            className="detail"
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') step(-1)
              if (e.key === 'ArrowRight') step(1)
            }}
          >
            <Picture
              key={current?.id || art.url}
              src={current?.blob || art.url}
              alt={current ? '作品原图' : art.title}
              onLoad={readDimensions}
            />
            {metadata}
            <p>{current?.prompt || art.prompt}</p>
            <div className="row between wrap">
              <div className="row">
                {total > 1 && (
                  <>
                    <button className="icon" aria-label="上一个" onClick={() => step(-1)}>
                      <ChevronLeft />
                    </button>
                    {position + 1} / {total}
                    <button className="icon" aria-label="下一个" onClick={() => step(1)}>
                      <ChevronRight />
                    </button>
                  </>
                )}
              </div>
              {current ? actions(current) : useButton}
            </div>
          </div>
        </Modal>
      )}
      {deleting && (
        <Modal title="删除这张作品？" onClose={() => setDeleting(undefined)}>
          <p className="muted">图像和对应的生成记录将一并删除，无法恢复。</p>
          <div className="row end">
            <button className="secondary" onClick={() => setDeleting(undefined)}>
              取消
            </button>
            <button className="primary remove" onClick={() => void remove(deleting)}>
              确认删除
            </button>
          </div>
        </Modal>
      )}
      {keyOpen && (
        <Keys
          active={key}
          apply={(k, msg) => {
            setKey(k)
            setLocked(!!prefs.get(VAULT))
            setKeyOpen(false)
            setFailure('')
            notify(msg)
          }}
          onClose={() => setKeyOpen(false)}
        />
      )}
      {notice && (
        <div role="status" className="toast" onClick={() => setNotice('')}>
          <Check />
          {notice}
        </div>
      )}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
