import { tr } from './i18n.ts'
import { useRef, useState, useEffect, type ReactNode, type ReactEventHandler } from 'react'
import { ChevronDown, X } from 'lucide-react'

export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={'modal' + (wide ? ' wide' : '')}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="inside">
        <div className="row between">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label={tr('关闭')} onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

// A displayed artwork can appear in the thumbnail strip, canvas and detail dialog at once.
// Sharing its URL lets the browser reuse image data until the last view unmounts.
const pictureUrls = new WeakMap<Blob, { url: string; users: number }>()

export function Picture({
  src,
  alt = '',
  className = '',
  lazy = false,
  onLoad,
}: {
  src: Blob | string
  alt?: string
  className?: string
  lazy?: boolean
  onLoad?: ReactEventHandler<HTMLImageElement>
}) {
  const [source, setSource] = useState<{ blob: Blob; url: string }>()
  useEffect(() => {
    if (typeof src === 'string') return
    const entry = pictureUrls.get(src) ?? { url: URL.createObjectURL(src), users: 0 }
    pictureUrls.set(src, entry)
    entry.users++
    setSource({ blob: src, url: entry.url })
    return () => {
      if (--entry.users === 0) {
        URL.revokeObjectURL(entry.url)
        pictureUrls.delete(src)
      }
    }
  }, [src])
  return (
    <img
      className={className}
      loading={lazy ? 'lazy' : 'eager'}
      src={typeof src === 'string' ? src : source?.blob === src ? source.url : undefined}
      onLoad={onLoad}
      alt={alt}
    />
  )
}

export function Select<T extends string | number>({
  label,
  value,
  options,
  change,
  icon,
  disabled = false,
}: {
  label: string
  value: T
  options: [T, string][]
  change: (v: T) => void
  icon?: ReactNode
  disabled?: boolean
}) {
  return (
    <label className="inputLabel">
      {label}
      <span className={'selectBox' + (icon ? ' hasIcon' : '')}>
        {icon}
        <select
          disabled={disabled}
          aria-label={label}
          value={value}
          onChange={(e) => change(options.find(([id]) => String(id) === e.target.value)![0])}
        >
          {options.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <ChevronDown />
      </span>
    </label>
  )
}
