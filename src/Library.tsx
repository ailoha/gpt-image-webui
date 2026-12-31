import { tr, language } from './i18n.ts'
import { useState, useEffect, useRef, useMemo, type Dispatch, type SetStateAction } from 'react'
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  Download,
  FolderOpen,
  Heart,
  ImagePlus,
  Images,
  LockKeyhole,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  deleteGallery,
  download,
  fullArtwork,
  isRaster,
  prefs,
  readGallery,
  saveBlob,
  saveGallery,
  type Artwork,
} from './studio'
import {
  bytesText,
  galleryEncrypted,
  galleryLocked,
  galleryOptions,
  labelGallery,
  lockGallery,
  setGalleryPassword,
  unlockGallery,
} from './gallery'
import { backup, imagesZip, restoreBackup } from './album'
import { Modal, Picture } from './ui'
import { storageKeys, projectName } from './storage'
import { ratioOf } from './resolution'
import './portfolio.css'

type Items = Dispatch<SetStateAction<Artwork[]>>
type Props = {
  items: Artwork[]
  setItems: Items
  keep: boolean
  setKeep: (value: boolean) => void
  unsaved: string[]
  notify: (message: string) => void
  open: (id: string) => void
  onUse: (files: File[]) => void
  onHome: () => void
  advanced: boolean
}

export function useArtwork(item: Artwork | undefined, notify: (s: string) => void) {
  const [loaded, setLoaded] = useState<Artwork>()
  const error = useRef(notify)
  error.current = notify
  useEffect(() => {
    let active = true
    setLoaded(undefined)
    if (item?.lazy)
      fullArtwork(item)
        .then((a) => {
          if (active) setLoaded(a)
        })
        .catch(() => {
          if (active) error.current(tr('无法读取原图，请刷新或解锁作品库'))
        })
    return () => {
      active = false
    }
  }, [item])
  return !item?.lazy ? item : loaded?.id === item.id ? loaded : undefined
}
type Dialog = 'storage' | 'organize' | 'remove' | 'backup' | 'import' | 'unlock' | 'encrypt' | 'decrypt'
const dialogs: Record<Dialog, string> = {
  storage: '作品库存储',
  organize: '整理作品',
  remove: '删除作品',
  backup: '导出作品备份',
  import: '恢复作品备份',
  unlock: '解锁作品库',
  encrypt: '加密作品库',
  decrypt: '关闭作品库加密',
}
const initial = {
  model: '',
  quality: '',
  format: '',
  ratio: '',
  folder: '',
  tag: '',
  size: '',
  from: '',
  until: '',
}
const filterLabels = {
  model: '模型',
  quality: '画质',
  format: '格式',
  ratio: '比例',
  folder: '文件夹',
  tag: '标签',
  size: '分辨率',
}
function fields(a: Artwork) {
  const size = a.actualSize || a.meta?.size || a.settings.size
  return {
    model: a.meta?.model || a.settings.model,
    quality: a.meta?.quality || a.settings.quality,
    format: a.settings.output_format.toUpperCase(),
    ratio: ratioOf(size),
    folder: a.folder || '',
    tag: a.tags || [],
    size,
  }
}
function date(value: number) {
  const d = new Date(value)
  return new Date(value - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
const sizeOf = (a: Artwork) => a.bytes ?? a.blob.size
const byPixels = (a: Artwork) => {
  const [w, h] = fields(a).size.split('x')
  return +w * +h || 0
}
const sorts: Record<string, (a: Artwork, b: Artwork) => number> = {
  最新在前: (a, b) => b.created - a.created,
  最早在前: (a, b) => a.created - b.created,
  分辨率最高: (a, b) => byPixels(b) - byPixels(a),
  文件最大: (a, b) => sizeOf(b) - sizeOf(a),
  批次费用最高: (a, b) => (b.batchCost ?? -1) - (a.batchCost ?? -1),
}
const pageSize = 24

export default function Library({
  items,
  setItems,
  keep,
  setKeep,
  unsaved,
  notify,
  open,
  onUse,
  onHome,
  advanced,
}: Props) {
  const [locked, setLocked] = useState(false)
  const [encrypted, setEncrypted] = useState(false)
  const [storage, setStorage] = useState<StorageEstimate>()
  const [savedRefs, setRefs] = useState(() => prefs.get(galleryOptions.references) === 'on')
  const [savedState, setState] = useState(() => prefs.get(galleryOptions.state) === 'on')
  const [stars, setStars] = useState(false)
  const [term, setTerm] = useState('')
  const [sort, setSort] = useState('最新在前')
  const [filters, setFilters] = useState(initial)
  const [expanded, setExpanded] = useState(false)
  const [page, setPage] = useState(0)
  const [selecting, setSelecting] = useState(false)
  const [ids, setIds] = useState<string[]>([])
  const [dialog, setDialog] = useState<Dialog>()
  const [focus, setFocus] = useState<Artwork[]>([])
  const [title, setTitle] = useState('')
  const [folder, setFolder] = useState('')
  const [tags, setTags] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [archive, setArchive] = useState<File>()
  const count = items.reduce((n, a) => n + sizeOf(a), 0)
  const selected = useMemo(() => {
    const map = new Map(items.map((a) => [a.id, a]))
    return ids.map((id) => map.get(id)).filter((a): a is Artwork => !!a)
  }, [ids, items])
  const facets = useMemo(() => {
    const keys = Object.keys(filterLabels) as (keyof typeof filterLabels)[]
    const list = items.map(fields)
    return keys.map((key) => ({
      key,
      values: Array.from(new Set(list.flatMap((v) => v[key]).filter(Boolean))).sort(),
    }))
  }, [items])
  const filtered = useMemo(
    () =>
      items
        .filter((a) => {
          if (stars && !a.starred) return false
          if (
            term &&
            ![a.prompt, a.title, a.folder, ...(a.tags || [])]
              .join(' ')
              .toLocaleLowerCase()
              .includes(term.trim().toLocaleLowerCase())
          )
            return false
          if (
            (filters.from && date(a.created) < filters.from) ||
            (filters.until && date(a.created) > filters.until)
          )
            return false
          const f = fields(a)
          return facets.every(
            ({ key }) =>
              !filters[key] || (key === 'tag' ? f.tag.includes(filters.tag) : f[key] === filters[key]),
          )
        })
        .sort(sorts[sort]),
    [items, stars, term, filters, sort, facets],
  )
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1)
  const index = Math.min(page, last)
  const rows = filtered.slice(index * pageSize, (index + 1) * pageSize)
  function status() {
    galleryLocked()
      .then(setLocked)
      .catch(() => {})
    galleryEncrypted()
      .then(setEncrypted)
      .catch(() => {})
    navigator.storage
      ?.estimate?.()
      .then(setStorage)
      .catch(() => {})
  }
  useEffect(status, [items.length])
  useEffect(() => setPage(0), [filters, sort, term, stars])
  function show(which?: Dialog, rows: Artwork[] = []) {
    setError('')
    setPassword('')
    setConfirm('')
    setArchive(undefined)
    setDialog(which)
    setFocus(rows)
    setTitle(rows[0]?.title || '')
    setFolder(rows.length === 1 ? rows[0].folder || '' : '')
    setTags(rows.length === 1 ? (rows[0].tags || []).join('，') : '')
    if (which === 'storage') status()
  }
  function reset() {
    setFilters(initial)
    setTerm('')
    setStars(false)
    setPage(0)
  }
  function finish() {
    setIds([])
    setSelecting(false)
    show()
  }
  async function task(fn: () => Promise<void>) {
    if (pending) return
    setPending(true)
    setError('')
    try {
      await fn()
    } catch {
      const msg =
        dialog === 'unlock'
          ? tr('解锁失败，请检查作品库口令。')
          : dialog === 'import'
            ? tr('恢复失败，请检查备份内容、存储空间或解锁状态。')
            : tr('操作失败，请检查解锁状态和浏览器存储空间。')
      if (dialog) setError(msg)
      else notify(msg)
    } finally {
      setPending(false)
    }
  }
  function setOption(key: string, v: boolean, set: (b: boolean) => void) {
    if (prefs.set(key, v ? 'on' : 'off')) set(v)
    else setError(tr('浏览器不允许保存设置'))
  }
  async function update(next: Artwork[]) {
    await labelGallery(next.filter((a) => !unsaved.includes(a.id)))
    const map = new Map(next.map((a) => [a.id, a]))
    setItems((prev) => prev.map((a) => map.get(a.id) ?? a))
  }
  async function operate() {
    if (dialog === 'remove') {
      const removing = new Set(focus.map((a) => a.id))
      const persisted = focus.filter((a) => !unsaved.includes(a.id))
      if (persisted.length) await deleteGallery(persisted.map((a) => a.id))
      setItems((prev) => prev.filter((a) => !removing.has(a.id)))
      finish()
    } else if (dialog === 'organize') {
      const single = focus.length === 1
      const input = tags
        .split(/[,，]/)
        .map((v) => v.trim())
        .filter(Boolean)
      await update(
        focus.map((a) => ({
          ...a,
          title: single ? title.trim() : a.title,
          folder: single || folder.trim() ? folder.trim() : a.folder,
          tags: [...new Set([...(single ? [] : a.tags || []), ...input])],
        })),
      )
      finish()
    } else if (dialog === 'unlock') {
      await unlockGallery(password)
      const data = await readGallery()
      setItems((prev) => [...prev, ...data.filter((a) => !prev.some((old) => old.id === a.id))])
      status()
      show()
    } else if (dialog === 'encrypt' || dialog === 'decrypt') {
      if (dialog === 'encrypt' && (password.length < 8 || password !== confirm)) {
        setError(tr('请填写两次相同的口令，至少 8 位。'))
        return
      }
      await setGalleryPassword(dialog === 'encrypt' ? password : null)
      status()
      show()
    } else if (dialog === 'backup') {
      saveBlob(await backup(focus), projectName + '-' + date(Date.now()) + '.gpt-image')
      show()
    } else if (dialog === 'import' && archive) {
      const list = await restoreBackup(archive, items)
      await saveGallery(list, true)
      const restored = await readGallery()
      setItems((prev) =>
        [...prev, ...restored.filter((item) => !prev.some((a) => a.id === item.id))].sort(
          sorts['最新在前'],
        ),
      )
      notify(tr('已恢复 ') + list.length + tr(' 张作品，已跳过重复记录'))
      finish()
      reset()
    }
  }
  async function useFiles(list: Artwork[]) {
    if (!list.length || list.length > 16) {
      notify(tr('请选择 1 至 16 张位图'))
      return
    }
    const files: File[] = []
    for (const item of list) {
      const { blob } = await fullArtwork(item)
      if (!isRaster(blob)) {
        notify(tr('参考图只支持 PNG、JPEG 或 WebP'))
        return
      }
      files.push(new File([blob], item.id + '.' + item.settings.output_format, { type: blob.type }))
    }
    onUse(files)
  }
  const allSelected = !!rows.length && rows.every((a) => ids.includes(a.id))
  const active = Object.values(filters).filter(Boolean).length
  return (
    <section className="library album">
      <div className="row between wrap libhead">
        <h2>
          <Images />
          {tr('作品库')}{' '}
          <small>
            {items.length}
            {tr(' 张 · ')}
            {bytesText(count)}
          </small>
        </h2>
        <div className="row wrap">
          {locked && (
            <button className="primary" onClick={() => show('unlock')}>
              <LockKeyhole />
              {tr('解锁作品库')}
            </button>
          )}
          {items.length > 0 && (
            <button
              className="secondary"
              aria-pressed={selecting}
              onClick={() => {
                setSelecting(!selecting)
                setIds([])
              }}
            >
              <CheckSquare />
              {selecting ? tr('退出多选') : tr('多选')}
            </button>
          )}
          <button className="secondary" onClick={() => show('storage')}>
            <Settings2 />
            {tr('存储与备份')}
          </button>
        </div>
      </div>
      <div className="row between wrap muted">
        <label className="row">
          <input
            type="checkbox"
            checked={keep}
            onChange={(e) => {
              setKeep(e.target.checked)
              if (!prefs.set(storageKeys.keep, e.target.checked ? 'on' : 'off'))
                notify(tr('偏好只在本页生效'))
            }}
          />
          {tr('在本机保存新作品及提示词')}
        </label>
        {locked
          ? tr('作品库已锁定，新作品仅本页可见')
          : keep
            ? encrypted
              ? tr('本地加密已开启')
              : tr('仅此浏览器可见，请定期备份')
            : tr('新作品将在刷新或关闭后消失')}
      </div>
      {storage?.quota && storage.usage && storage.usage / storage.quota > 0.8 ? (
        <p className="alert">{tr('当前站点存储空间已使用超过 80%，请先备份重要作品。')}</p>
      ) : null}
      {items.length > 0 && (
        <>
          <div className="row between wrap filters">
            <div className="row wrap">
              <button aria-pressed={!stars} onClick={() => setStars(false)}>
                {tr('全部作品')}
              </button>
              <button aria-pressed={stars} onClick={() => setStars(true)}>
                <Heart />
                {tr('已收藏')}
              </button>
              <button aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
                <SlidersHorizontal />
                {tr('筛选')}
                {active ? ' · ' + active : ''}
              </button>
            </div>
            <label>
              <Search />
              <input
                type="search"
                aria-label={tr('搜索作品')}
                placeholder={tr('搜名称、标签或提示词')}
                value={term}
                onChange={(e) => setTerm(e.target.value)}
              />
            </label>
          </div>
          {expanded && (
            <div className="album-filters card">
              <label>
                {tr('排序')}
                <select value={sort} onChange={(e) => setSort(e.target.value)}>
                  {Object.keys(sorts).map((k) => (
                    <option key={k} value={k}>
                      {tr(k)}
                    </option>
                  ))}
                </select>
              </label>
              {facets.map(({ key, values }) => (
                <label key={key}>
                  {tr(filterLabels[key])}
                  <select
                    aria-label={tr('筛选{0}', tr(filterLabels[key]))}
                    value={filters[key]}
                    onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
                  >
                    <option value="">{tr('全部')}</option>
                    {values.map((v) => (
                      <option key={v} value={v}>
                        {v.replace('gpt-image-2.6-', '')}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                {tr('起始日期')}
                <input
                  type="date"
                  value={filters.from}
                  onChange={(e) => setFilters({ ...filters, from: e.target.value })}
                />
              </label>
              <label>
                {tr('结束日期')}
                <input
                  type="date"
                  value={filters.until}
                  onChange={(e) => setFilters({ ...filters, until: e.target.value })}
                />
              </label>
              <button className="secondary" onClick={reset}>
                {tr('重置筛选')}
              </button>
            </div>
          )}
          {selecting && (
            <div className="row wrap album-bulk card">
              <button
                className="link"
                onClick={() =>
                  setIds(
                    allSelected
                      ? ids.filter((id) => !rows.some((a) => a.id === id))
                      : [...new Set([...ids, ...rows.map((a) => a.id)])],
                  )
                }
              >
                {allSelected ? tr('取消本页') : tr('全选本页')}
              </button>
              <small>
                {tr('已选 ')}
                {selected.length}
              </small>
              <button
                className="secondary"
                disabled={!selected.length || pending}
                onClick={() => void task(() => useFiles(selected))}
              >
                {tr('作为参考图')}
              </button>
              <button
                className="secondary"
                disabled={!selected.length || pending}
                onClick={() => show('organize', selected)}
              >
                {tr('整理')}
              </button>
              <button
                className="secondary"
                disabled={!selected.length || pending}
                onClick={() =>
                  void task(async () => saveBlob(await imagesZip(selected), projectName + '.zip'))
                }
              >
                {tr('下载 ZIP')}
              </button>
              <button
                className="secondary"
                disabled={!selected.length || pending}
                onClick={() => show('backup', selected)}
              >
                {tr('备份所选')}
              </button>
              <button
                className="secondary danger"
                disabled={!selected.length || pending}
                onClick={() => show('remove', selected)}
              >
                {tr('删除所选')}
              </button>
              <button className="link" onClick={() => setIds([])}>
                {tr('取消选择')}
              </button>
            </div>
          )}
        </>
      )}
      {pending && !dialog && (
        <p className="hint" role="status">
          {tr('正在处理，请保持页面打开…')}
        </p>
      )}
      {rows.length ? (
        <div className="grid">
          {rows.map((a) => {
            const selectedIndex = ids.indexOf(a.id)
            return (
              <div className={'card tile' + (selecting && selectedIndex >= 0 ? ' chosen' : '')} key={a.id}>
                <button
                  className="tileimg"
                  aria-label={selecting ? tr('选择作品') : tr('查看作品')}
                  aria-pressed={selecting ? selectedIndex >= 0 : undefined}
                  onClick={() =>
                    selecting
                      ? setIds(selectedIndex >= 0 ? ids.filter((id) => id !== a.id) : [...ids, a.id])
                      : open(a.id)
                  }
                >
                  <Picture lazy src={a.thumb || a.blob} alt={a.title || a.prompt} />
                  {selecting && (
                    <span className="album-tick">{selectedIndex >= 0 ? selectedIndex + 1 : ''}</span>
                  )}
                </button>
                <div className="tiledata">
                  <p title={a.prompt}>{a.title || a.prompt}</p>
                  {a.tags?.length || a.folder ? (
                    <div className="album-tags">
                      {[a.folder, ...(a.tags || [])].filter(Boolean).join(' · ')}
                    </div>
                  ) : null}
                  <div className="row">
                    <small>
                      {unsaved.includes(a.id)
                        ? tr('仅本页')
                        : new Date(a.created).toLocaleDateString(language())}
                    </small>
                    <button
                      className={'icon' + (a.starred ? ' liked' : '')}
                      disabled={pending}
                      aria-label={a.starred ? tr('取消收藏') : tr('收藏')}
                      title={tr('收藏')}
                      onClick={() => void task(() => update([{ ...a, starred: !a.starred }]))}
                    >
                      <Heart fill={a.starred ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      className="icon"
                      title={tr('整理作品')}
                      aria-label={tr('整理作品')}
                      onClick={() => show('organize', [a])}
                    >
                      <FolderOpen />
                    </button>
                    <button
                      className="icon"
                      title={tr('下载')}
                      aria-label={tr('下载')}
                      onClick={() => void download(a)}
                    >
                      <Download />
                    </button>
                    <button
                      className="icon"
                      title={tr('删除')}
                      aria-label={tr('删除')}
                      onClick={() => show('remove', [a])}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="empty">
          <ImagePlus />
          <h3>{items.length ? tr('没有匹配的作品') : locked ? tr('作品已加密') : tr('还没有作品')}</h3>
          {items.length ? (
            <button className="secondary" onClick={reset}>
              {tr('清除筛选')}
            </button>
          ) : locked ? (
            <button className="secondary" onClick={() => show('unlock')}>
              {tr('输入作品库口令')}
            </button>
          ) : (
            <button className="primary" onClick={onHome}>
              <Sparkles />
              {tr('开始创作')}
            </button>
          )}
        </div>
      )}
      {last > 0 && (
        <div className="row album-pages">
          <button
            className="icon"
            disabled={!index}
            aria-label={tr('上一页')}
            onClick={() => setPage(index - 1)}
          >
            <ChevronLeft />
          </button>
          {index + 1} / {last + 1}
          <button
            className="icon"
            disabled={index === last}
            aria-label={tr('下一页')}
            onClick={() => setPage(index + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      {dialog && (
        <Modal title={tr(dialogs[dialog])} onClose={() => !pending && show()}>
          <div className="stack album-options">
            {dialog === 'storage' && (
              <>
                <p className="muted">
                  {tr('已载入原图约 ')}
                  {bytesText(count)}
                  {storage?.quota
                    ? tr(' · 本站占用 ') + bytesText(storage.usage || 0) + ' / ' + bytesText(storage.quota)
                    : ''}
                  {tr('。浏览器清理数据会删除作品，重要作品请另行备份。')}
                </p>
                {advanced && (
                  <>
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={savedRefs}
                        onChange={(e) => setOption(galleryOptions.references, e.target.checked, setRefs)}
                      />
                      {tr('同时保存参考图、链接和标注或遮罩')}
                    </label>
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={savedState}
                        onChange={(e) => setOption(galleryOptions.state, e.target.checked, setState)}
                      />
                      {tr('同时保存 OpenAI 加密编辑状态')}
                    </label>
                    <p className="muted">
                      {tr('这两项只影响新作品。参考图、链接和编辑状态可能含敏感信息，建议开启作品库加密。')}
                    </p>
                  </>
                )}
                {locked ? (
                  <button className="secondary" onClick={() => show('unlock')}>
                    {tr('解锁作品库')}
                  </button>
                ) : (
                  <>
                    <div className="row wrap">
                      <button
                        className="secondary"
                        disabled={!items.length}
                        onClick={() => show('backup', items)}
                      >
                        <Archive />
                        {tr('导出全部作品')}
                      </button>
                      <button className="secondary" onClick={() => show('import')}>
                        <Upload />
                        {tr('恢复备份')}
                      </button>
                    </div>
                    <div className="row wrap">
                      {encrypted && (
                        <button
                          className="secondary"
                          onClick={() => {
                            lockGallery()
                            setItems((prev) => prev.filter((a) => unsaved.includes(a.id)))
                            setIds([])
                            status()
                            show()
                          }}
                        >
                          <LockKeyhole />
                          {tr('锁定作品库')}
                        </button>
                      )}
                      <button className="link" onClick={() => show(encrypted ? 'decrypt' : 'encrypt')}>
                        {encrypted ? tr('关闭作品库加密') : tr('开启作品库加密')}
                      </button>
                    </div>
                  </>
                )}
                <small>
                  {tr(
                    '加密仅保护保存在 IndexedDB 的作品。当前页面、其他标签页、提示词草稿、费用记录和导出的文件单独管理。',
                  )}
                </small>
              </>
            )}
            {dialog === 'remove' && (
              <p>
                {tr('将删除 ')}
                {focus.length}
                {tr(' 张作品和对应图片记录。删除后无法恢复。')}
              </p>
            )}
            {dialog === 'organize' && (
              <>
                {focus.length === 1 && (
                  <label>
                    {tr('作品名称')}
                    <input
                      maxLength={120}
                      value={title}
                      placeholder={tr('默认使用提示词')}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                )}
                <label>
                  {tr('文件夹')}
                  <input
                    maxLength={80}
                    list="album-folders"
                    value={folder}
                    placeholder={focus.length > 1 ? tr('留空保持不变') : tr('输入文件夹名称')}
                    onChange={(e) => setFolder(e.target.value)}
                  />
                </label>
                <datalist id="album-folders">
                  {facets
                    .find((f) => f.key === 'folder')
                    ?.values.map((v) => (
                      <option key={v} value={v} />
                    ))}
                </datalist>
                <label>
                  {focus.length > 1 ? tr('添加标签') : tr('标签')}
                  <input
                    maxLength={200}
                    value={tags}
                    placeholder={tr('使用逗号分隔')}
                    onChange={(e) => setTags(e.target.value)}
                  />
                </label>
              </>
            )}
            {dialog === 'backup' && (
              <p>
                {tr('导出 ')}
                {focus.length}{' '}
                {tr(
                  '张作品、提示词、生成信息及当前可用的参考图、链接、编辑状态。备份文件不加密，可能包含临时作品和敏感信息，请妥善保管。',
                )}
              </p>
            )}
            {dialog === 'import' && (
              <>
                <p>{tr('只导入自己导出的可信文件。恢复会在本机保存作品及备份中的附件，跳过重复作品。')}</p>
                <input
                  aria-label={tr('作品备份文件')}
                  type="file"
                  accept=".gpt-image"
                  onChange={(e) => setArchive(e.target.files?.[0])}
                />
              </>
            )}
            {(dialog === 'encrypt' || dialog === 'unlock') && (
              <>
                <p className="muted">
                  {dialog === 'encrypt'
                    ? tr(
                        '将加密全部已保存的作品及后续新作品。作品库口令独立于网站登录密码，刷新后需重新解锁。忘记口令无法恢复，请先备份。',
                      )
                    : tr('请输入独立的作品库口令。解锁状态仅在本页有效。')}
                </p>
                <label>
                  {tr('作品库口令')}
                  <input
                    type="password"
                    autoComplete="off"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={tr('至少 8 位，请使用独立口令')}
                  />
                </label>
                {dialog === 'encrypt' && (
                  <label>
                    {tr('再次输入口令')}
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
            {dialog === 'decrypt' && (
              <p>{tr('关闭后，已保存作品及后续新作品将以未加密方式保存在当前浏览器中。')}</p>
            )}
            {error && (
              <p className="danger" role="alert">
                {error}
              </p>
            )}
            {dialog !== 'storage' && (
              <div className="row end">
                <button className="secondary" disabled={pending} onClick={() => show()}>
                  {tr('取消')}
                </button>
                <button
                  className={'primary' + (dialog === 'remove' ? ' remove' : '')}
                  disabled={pending || (dialog === 'import' && !archive)}
                  onClick={() => void task(operate)}
                >
                  {pending
                    ? tr('处理中…')
                    : {
                        remove: tr('确认删除'),
                        backup: tr('导出备份'),
                        import: tr('确认恢复'),
                        organize: tr('保存'),
                        unlock: tr('解锁'),
                        encrypt: tr('确认加密'),
                        decrypt: tr('确认关闭'),
                      }[dialog]}
                </button>
              </div>
            )}
          </div>
        </Modal>
      )}
    </section>
  )
}
