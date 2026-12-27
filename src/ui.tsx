import { useRef, useState, useEffect, type ReactNode } from 'react'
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
          <button type="button" className="icon" aria-label="关闭" onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Picture({
  src,
  alt = '',
  className = '',
  lazy = false,
}: {
  src: Blob | string
  alt?: string
  className?: string
  lazy?: boolean
}) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (typeof src === 'string') return
    const u = URL.createObjectURL(src)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [src])
  return (
    <img
      className={className}
      loading={lazy ? 'lazy' : 'eager'}
      src={typeof src === 'string' ? src : url || undefined}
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
