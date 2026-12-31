import { tr } from './i18n.ts'
import { useState, useRef, useEffect, type ReactNode } from 'react'
import {
  ChevronUp,
  ChevronDown,
  ChevronsUp,
  ImagePlus,
  Link2,
  ImageIcon,
  PenLine,
  Brush,
  X,
  GripVertical,
  Shuffle,
  Images,
} from 'lucide-react'
import type { Draft } from './Composer'
import { type Reference, validateReference } from './api'
import { isRaster } from './studio'
import { metadataFree } from './imageFiles'
import { sizeError } from './resolution'
import { Picture, Modal } from './ui'
import Markup from './Markup'

type Props = {
  draft: Draft
  change: (patch: Partial<Draft>) => void
  notify: (text: string) => void
  busy: boolean
  active: boolean
  pro?: boolean
  chat?: boolean
  publicSite?: boolean
  pickReferences?: () => void
  children: ReactNode
  firstSize?: string
}
export function sourceName(ref: Reference) {
  if (typeof ref !== 'string') return ref.name
  if (ref.startsWith('data:')) return tr('Base64 图片')
  if (ref.startsWith('file-')) return ref
  try {
    return new URL(ref).hostname
  } catch {
    return tr('远程图片')
  }
}
export function useDimensions(file?: Reference) {
  const [value, setValue] = useState<{ file: File; size: string }>()
  useEffect(() => {
    if (!file || typeof file === 'string') return
    let valid = true
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      if (valid) setValue({ file, size: img.naturalWidth + 'x' + img.naturalHeight })
    }
    img.src = url
    return () => {
      valid = false
      URL.revokeObjectURL(url)
    }
  }, [file])
  return file && file === value?.file ? value.size : undefined
}

function normalizeInput(input: string) {
  const raw = input.trim()
  if (/^(?:https:\/\/|file-)/i.test(raw)) return raw
  const compact = raw.replace(/\s/g, '')
  const fmt = compact.startsWith('iVBORw0KGgo')
    ? 'png'
    : compact.startsWith('/9j/')
      ? 'jpeg'
      : compact.startsWith('UklGR')
        ? 'webp'
        : ''
  return fmt ? 'data:image/' + fmt + ';base64,' + compact : compact
}

function Preview({ src, n }: { src: Reference; n: number }) {
  const [size, setSize] = useState('')
  const local = typeof src !== 'string'
  return (
    <>
      {local || src.startsWith('data:') ? (
        <Picture
          src={src}
          alt={tr('参考图 ') + n}
          onLoad={(e) => setSize(e.currentTarget.naturalWidth + ' × ' + e.currentTarget.naturalHeight)}
        />
      ) : (
        <span className="remoteBadge">
          <Link2 />
        </span>
      )}
      <div className="refName">
        <b>
          {n === 1 ? tr('首图') : tr('图 ') + n} · {sourceName(src)}
        </b>
        <small>
          {local || src.startsWith('data:') ? size : ''}{' '}
          {local
            ? ' · ' + (src.size / 1e6).toFixed(2) + ' MB'
            : !src.startsWith('data:')
              ? tr('由 OpenAI 在提交时读取')
              : ''}
        </small>
      </div>
    </>
  )
}

export function References({
  draft,
  change,
  notify,
  busy,
  active,
  pro,
  chat,
  publicSite,
  pickReferences,
  children,
  firstSize,
}: Props) {
  const {
    images,
    markup,
    mask,
    settings: s,
    encrypted_edit_state: state,
    previous_request_id: prior,
  } = draft
  const refs = draft.references ?? images
  const roles = refs.map((_, i) => draft.roles?.[i] || '')
  const first = refs[0]
  const available = !!first && typeof first !== 'string' && !state && !prior
  const [drag, setDrag] = useState(false)
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [drawing, setDrawing] = useState<'mask' | 'markup'>()
  const [preview, setPreview] = useState<Reference>()
  const [working, setWorking] = useState(false)
  const [edge, setEdge] = useState(0)
  const [error, setError] = useState('')
  const remoteLayer = useRef<HTMLInputElement>(null)
  const layerType = useRef<'mask' | 'markup'>('markup')
  const picker = useRef<HTMLInputElement>(null)
  const managerPicker = useRef<HTMLInputElement>(null)
  const replace = useRef<number | undefined>(undefined)
  const from = useRef<number | undefined>(undefined)
  const max = state ? 2 : 16
  const diagram = !!(markup || mask || state || prior)
  const report = (msg: string) => (open ? setError(msg) : notify(msg))
  function update(next: Reference[], newRoles: string[]) {
    if (next.length > max) return report(tr('最多可添加 ') + max + tr(' 张参考图。'))
    const local = next.filter((f) => typeof f !== 'string')
    const changed = first !== next[0]
    if (changed && diagram && !confirm(tr('更换首图会移除关联的图层和连续编辑状态，确定继续吗？'))) return
    change({
      images: local,
      references: local.length === next.length ? undefined : next,
      roles: newRoles,
      ...(changed && {
        mask: undefined,
        markup: undefined,
        strictMask: false,
        encrypted_edit_state: undefined,
        previous_request_id: undefined,
      }),
      ...((!next.length || (changed && prior)) && { settings: { ...s, store: false } }),
    })
    setError('')
  }
  function add(files: File[], i?: number) {
    if (!files.length || busy) return
    if (files.some((f) => !isRaster(f) || !f.size || f.size >= 50_000_000))
      return report(tr('请添加小于 50 MB 的 PNG、JPEG 或 WebP 图片'))
    if (i !== undefined)
      return update(
        refs.map((f, j) => (j === i ? files[0] : f)),
        roles,
      )
    update([...refs, ...files], roles)
  }
  function remove(i: number) {
    update(
      refs.filter((_, k) => i !== k),
      roles.filter((_, k) => i !== k),
    )
  }
  function move(a: number, b: number) {
    if (a === b || a < 0 || b < 0 || a >= refs.length || b >= refs.length) return
    const list = [...refs]
    list.splice(b, 0, list.splice(a, 1)[0])
    roles.splice(b, 0, roles.splice(a, 1)[0])
    update(list, roles)
  }
  function loadRemote() {
    const src = normalizeInput(input)
    const issue = validateReference(src)
    if (issue) return setError(issue)
    update([...refs, src], roles)
    setInput('')
  }
  async function strip() {
    setWorking(true)
    setError('')
    try {
      const cleaned: Reference[] = []
      for (const ref of refs) cleaned.push(typeof ref === 'string' ? ref : await metadataFree(ref, edge))
      update(cleaned, roles)
    } catch {
      setError(tr('无法重编码图片，请缩小输出尺寸或检查文件。'))
    } finally {
      setWorking(false)
    }
  }
  useEffect(() => {
    if (!active || prior) return
    const paste = (e: ClipboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if (e.clipboardData?.files.length) {
        e.preventDefault()
        add([...e.clipboardData.files])
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })
  const dragEvents = (i: number) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData('text/plain', String(i + 1))
      from.current = i
    },
    onDragEnd: () => {
      from.current = undefined
    },
    onDragOver: (e: React.DragEvent) => {
      if (from.current !== undefined) {
        e.preventDefault()
        e.stopPropagation()
      }
    },
    onDrop: (e: React.DragEvent) => {
      if (from.current !== undefined) {
        e.preventDefault()
        e.stopPropagation()
        move(from.current, i)
        from.current = undefined
      }
    },
  })
  const display = Array.from(draft.prompt.trim()).length
  const legal = firstSize && !sizeError(firstSize, false)
  return (
    <>
      <div
        className={'promptBox' + (drag ? ' drag' : '')}
        onDragOver={(e) => {
          e.preventDefault()
          if (!prior) setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          if (!prior) add([...e.dataTransfer.files])
        }}
      >
        {children}
        {!!refs.length && (
          <div className="refs">
            {refs.map((f, i) => (
              <div key={i} {...dragEvents(i)}>
                <button
                  className="refThumb"
                  aria-label={tr('管理参考图 ') + (i + 1)}
                  type="button"
                  onClick={() => setOpen(true)}
                >
                  {typeof f !== 'string' || f.startsWith('data:') ? (
                    <Picture src={f} alt={tr('参考图 ') + (i + 1)} />
                  ) : (
                    <Link2 />
                  )}
                  {!i && markup && <Picture src={markup} className="overlay" />}
                  <b>{i + 1}</b>
                </button>
                <button aria-label={tr('移除参考图 ') + (i + 1)} type="button" onClick={() => remove(i)}>
                  <X />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="promptFoot row between wrap">
          {!prior && (
            <div className="row wrap">
              <input
                type="file"
                multiple
                hidden
                accept="image/jpeg,image/png,image/webp"
                ref={picker}
                onChange={(e) => {
                  add([...(e.target.files || [])])
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                className="addRef"
                title={tr('选择、拖放或粘贴图片，每张小于 50 MB')}
                onClick={() => picker.current?.click()}
              >
                <ImagePlus />
                {tr('参考图')}
                {refs.length ? ' ' + refs.length : ''}
              </button>
              {(pro || refs.length > 0 || pickReferences) && (
                <button
                  type="button"
                  className="link"
                  aria-label={tr('管理参考图')}
                  onClick={() => setOpen(true)}
                >
                  {refs.length ? tr('管理') : tr('更多来源')}
                </button>
              )}
            </div>
          )}
          <small>{display} / 32000</small>
        </div>
      </div>
      {available && (!chat || pro) && (
        <div className="row wrap refEdit">
          {!chat && !mask && (
            <button type="button" className="link" onClick={() => setDrawing('markup')}>
              <PenLine />
              {markup ? tr('修改标注') : tr('标注首图')}
            </button>
          )}
          {(pro || mask) && !markup && s.output_format !== 'gif' && (
            <button type="button" className="link" onClick={() => setDrawing('mask')}>
              <Brush />
              {mask ? tr('修改遮罩') : tr('局部重绘')}
            </button>
          )}
          {(mask || markup) && (
            <button
              className="link muted"
              type="button"
              onClick={() => change({ mask: undefined, markup: undefined, strictMask: false })}
            >
              {tr('移除图层')}
            </button>
          )}
        </div>
      )}
      {pro && typeof first === 'string' && !state && !prior && (!chat || s.output_format !== 'gif') && (
        <div className="group">
          <div className="row wrap refEdit">
            <input
              type="file"
              hidden
              accept="image/png"
              ref={remoteLayer}
              aria-label={tr('上传远程首图的 PNG 图层')}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                const isMask = layerType.current === 'mask'
                if (
                  file.type !== 'image/png' ||
                  !file.size ||
                  file.size >= (isMask ? 4_000_000 : 50_000_000)
                ) {
                  notify(tr('请上传小于 ') + (isMask ? '4' : '50') + tr(' MB 的透明 PNG。'))
                  return
                }
                change({
                  mask: isMask ? file : undefined,
                  markup: isMask ? undefined : file,
                  strictMask: false,
                })
              }}
            />
            {!chat && !mask && (
              <button
                className="link"
                onClick={() => {
                  layerType.current = 'markup'
                  remoteLayer.current?.click()
                }}
              >
                <PenLine />
                {markup ? tr('替换标注') : tr('导入标注')}
              </button>
            )}
            {s.output_format !== 'gif' && !markup && (
              <button
                className="link"
                onClick={() => {
                  layerType.current = 'mask'
                  remoteLayer.current?.click()
                }}
              >
                <Brush />
                {mask ? tr('替换遮罩') : tr('导入遮罩')}
              </button>
            )}
            {(mask || markup) && (
              <button
                className="link muted"
                onClick={() => change({ mask: undefined, markup: undefined, strictMask: false })}
              >
                {tr('移除图层')}
              </button>
            )}
          </div>
          <small className="muted">{tr('远程首图支持导入同尺寸的透明 PNG，尺寸由 API 校验。')}</small>
        </div>
      )}
      {markup && <small className="muted">{tr('请在提示词中说明标记区域的改动，并要求去掉笔迹。')}</small>}
      {mask && available && (
        <div className="group refStrict">
          <label className="row">
            <input
              type="checkbox"
              disabled={!legal && !draft.strictMask}
              checked={!!draft.strictMask}
              onChange={(e) =>
                change({
                  strictMask: e.target.checked,
                  ...(e.target.checked &&
                    firstSize && { settings: { ...s, output_format: 'png', size: firstSize } }),
                })
              }
            />
            {tr('严格保留未选区域')}
          </label>
          <small className="muted">
            {legal
              ? tr('选中后以首图尺寸生成 PNG，在本地合成，羽化边缘会混合原图与成图。')
              : tr('首图尺寸需符合静态图 API 限制才能启用本地合成。')}
          </small>
        </div>
      )}
      {drawing && available && (
        <Markup
          image={first}
          initial={drawing === 'mask' ? mask : markup}
          mask={drawing === 'mask'}
          onClose={() => setDrawing(undefined)}
          onApply={(file) => {
            change(
              drawing === 'mask'
                ? { mask: file, markup: undefined, strictMask: !!file && draft.strictMask }
                : { markup: file, mask: undefined, strictMask: false },
            )
            setDrawing(undefined)
          }}
        />
      )}
      {open && (
        <Modal
          title={tr('参考图管理')}
          onClose={() => {
            if (!working) {
              setOpen(false)
              setError('')
              setInput('')
            }
          }}
        >
          <fieldset className="stack referenceManager" disabled={working}>
            <div className="row wrap">
              <input
                type="file"
                multiple
                hidden
                accept="image/png,image/webp,image/jpeg"
                ref={managerPicker}
                onChange={(e) => {
                  add([...(e.target.files || [])], replace.current)
                  replace.current = undefined
                  e.target.value = ''
                }}
              />
              <button
                className="secondary"
                type="button"
                onClick={() => {
                  replace.current = undefined
                  managerPicker.current?.click()
                }}
              >
                <ImagePlus />
                {tr('本地图片')}
              </button>
              {pickReferences && (
                <button
                  className="secondary"
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    pickReferences()
                  }}
                >
                  <Images />
                  {tr('从作品库选择')}
                </button>
              )}
              <span className="muted">
                {refs.length} / {max}
              </span>
            </div>
            {pro && !publicSite && (
              <div className="group">
                <div className="row">
                  <input
                    type="text"
                    autoComplete="off"
                    aria-label={tr('远程参考图')}
                    placeholder={tr('HTTPS 网址、file- ID 或 Base64 图片')}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        loadRemote()
                      }
                    }}
                  />
                  <button type="button" className="secondary" onClick={loadRemote}>
                    {tr('添加')}
                  </button>
                </div>
                <small className="muted">
                  {tr('网址或 ID 由 OpenAI 读取。需要绘制图层时，请将本地文件放在首位。')}
                </small>
              </div>
            )}
            {!!refs.length && (
              <>
                <div className="row between">
                  <small className="muted">{tr('可拖动排序，图层作用于首图。')}</small>
                  <button className="link danger" onClick={() => update([], [])}>
                    {tr('清空全部')}
                  </button>
                </div>
                <div className="refList">
                  {refs.map((ref, i) => (
                    <div key={i} className="group refItem" {...dragEvents(i)}>
                      <div className="row">
                        <GripVertical />
                        <button
                          className="refView"
                          disabled={typeof ref === 'string' && !ref.startsWith('data:')}
                          title={tr('放大查看')}
                          onClick={() => setPreview(ref)}
                        >
                          <Preview src={ref} n={i + 1} />
                        </button>
                        <button
                          type="button"
                          className="icon"
                          aria-label={tr('删除第 {0} 张', i + 1)}
                          onClick={() => remove(i)}
                        >
                          <X />
                        </button>
                      </div>
                      <div className="row wrap">
                        <input
                          className="fill"
                          aria-label={tr('图 {0} 用途', i + 1)}
                          placeholder={tr('用途，如仅参考构图')}
                          maxLength={220}
                          value={roles[i]}
                          onChange={(e) => {
                            roles[i] = e.target.value
                            change({ roles })
                          }}
                        />
                        <div className="row refMoves">
                          <button
                            type="button"
                            className="icon"
                            disabled={!i}
                            title={tr('设为首图')}
                            onClick={() => move(i, 0)}
                          >
                            <ChevronsUp />
                          </button>
                          <button
                            type="button"
                            className="icon"
                            disabled={!i}
                            title={tr('上移')}
                            onClick={() => move(i, i - 1)}
                          >
                            <ChevronUp />
                          </button>
                          <button
                            type="button"
                            className="icon"
                            disabled={i === refs.length - 1}
                            title={tr('下移')}
                            onClick={() => move(i, i + 1)}
                          >
                            <ChevronDown />
                          </button>
                          <button
                            type="button"
                            className="icon"
                            title={tr('替换')}
                            onClick={() => {
                              replace.current = i
                              managerPicker.current?.click()
                            }}
                          >
                            <Shuffle />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {images.length > 0 && !state && (
                  <details>
                    <summary>{tr('移除照片元数据与缩小图片')}</summary>
                    <p className="muted">
                      {tr(
                        '在本页重编码全部本地参考图，去除 EXIF 等信息。像素和文件体积可能变化，动画只留首帧。原文件不受影响。',
                      )}
                    </p>
                    <div className="row">
                      <select
                        aria-label={tr('清理参考图尺寸')}
                        value={edge}
                        onChange={(e) => setEdge(+e.target.value)}
                      >
                        <option value="0">{tr('原尺寸')}</option>
                        {[3840, 2560, 2048, 1536, 1024].map((n) => (
                          <option key={n} value={n}>
                            {tr('最长边 ')}
                            {n} px
                          </option>
                        ))}
                      </select>
                      <button className="secondary" type="button" onClick={strip}>
                        <ImageIcon />
                        {working ? tr('正在清理') : tr('移除元数据')}
                      </button>
                    </div>
                  </details>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="bad">
                {error}
              </p>
            )}
            <button
              type="button"
              className="primary"
              onClick={() => {
                setError('')
                setInput('')
                setOpen(false)
              }}
            >
              {tr('完成')}
            </button>
          </fieldset>
        </Modal>
      )}
      {preview && (
        <Modal title={tr('参考图预览')} onClose={() => setPreview(undefined)} wide>
          <Picture src={preview} className="referenceLarge" alt={tr('参考图预览')} />
        </Modal>
      )}
    </>
  )
}
