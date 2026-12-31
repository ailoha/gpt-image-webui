import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Images, Share } from 'lucide-react'
import { imageElement } from './gallery'
import { png } from './imageFiles'
import { tr } from './i18n'
import { download, fullArtwork, type Artwork } from './studio'
import { Modal, Picture } from './ui'

// A full-size, inert <img> also enables the browser's native long-press menu.
// SVG always uses the sanitized display version. Convert WebP for Photos apps
// that accept file sharing but don't offer to import that format.
async function photoFile(item: Artwork) {
  let { blob } = await fullArtwork(item)
  if (blob.type === 'image/svg+xml' || blob.type === 'image/webp') {
    const image = await imageElement(blob)
    const w = image.naturalWidth,
      h = image.naturalHeight
    if (!w || !h || w * h > 16777216) throw Error()
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error()
    ctx.drawImage(image, 0, 0)
    blob = await png(canvas)
  }
  const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/gif' ? 'gif' : 'png'
  return new File([blob], 'image-' + item.id.slice(0, 8) + '.' + ext, { type: blob.type })
}

function PhotoDialog({ item, close }: { item: Artwork; close: () => void }) {
  const [file, setFile] = useState<File>()
  const [failed, fail] = useState(false)
  const [busy, setBusy] = useState(false)
  const [shareable, canShare] = useState(false)
  useEffect(() => {
    let alive = true
    photoFile(item)
      .then((image) => {
        if (!alive) return
        setFile(image)
        try {
          canShare(typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [image] }))
        } catch {
          canShare(false)
        }
      })
      .catch(() => {
        if (alive) fail(true)
      })
    return () => {
      alive = false
    }
  }, [item])
  async function share() {
    if (!file || busy) return
    setBusy(true)
    try {
      // Keep this call synchronous with the tap. Do not share a link, metadata
      // or the prompt, and don't treat a dismissed sheet as a successful save.
      await navigator.share({ files: [file] })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') canShare(false)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={tr('保存到相册')} onClose={close}>
      {file ? (
        <Picture src={file} className="photo-original" alt={tr('长按保存图片')} />
      ) : (
        <p role="status">{failed ? tr('无法准备相册图片，请下载原文件。') : tr('正在准备图片…')}</p>
      )}
      {file && (
        <p className="photo-hint">
          {shareable
            ? tr('在 iPhone 分享菜单中选择“存储图像”。安卓可选择相册应用，或长按上图保存。')
            : tr('长按上图，选择“存储到照片”或“保存图片”。如果浏览器没有此选项，请下载原文件。')}
        </p>
      )}
      {file && item.settings.output_format !== file.type.slice(6) && (
        <small className="muted">{tr('相册使用 PNG 副本，下载保留原格式。')}</small>
      )}
      <div className="row wrap photo-actions">
        {shareable && (
          <button className="primary" disabled={busy} onClick={() => void share()}>
            <Share />
            {tr('打开系统分享')}
          </button>
        )}
        <button className="secondary" onClick={() => void download(item)}>
          <Download />
          {tr('下载原文件')}
        </button>
      </div>
    </Modal>
  )
}

export function SaveActions({ item, compact = false }: { item: Artwork; compact?: boolean }) {
  const [open, show] = useState(false)
  const touch = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches
  const label = tr('保存到相册')
  return (
    <>
      {(!touch || !compact) && (
        <button
          className={compact || touch ? 'icon' : 'primary'}
          aria-label={tr('下载')}
          title={tr('下载')}
          onClick={() => void download(item)}
        >
          <Download />
          {!compact && !touch && tr('下载')}
        </button>
      )}
      {touch && (
        <button
          className={compact ? 'icon' : 'primary photo-save'}
          title={label}
          aria-label={label}
          onClick={() => show(true)}
        >
          <Images />
          {!compact && label}
        </button>
      )}
      {open &&
        createPortal(<PhotoDialog key={item.id} item={item} close={() => show(false)} />, document.body)}
    </>
  )
}
