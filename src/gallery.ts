import { tr } from './i18n.ts'
import { galleryDatabase } from './storage'
import { seal, unseal } from './vault'
import type { Artwork } from './studio'

const summaries = 'gallery'
const files = 'gallery-files'
const config = 'gallery-config'
type State = { vault?: string; revision: number; epoch?: number }
type Session = { vault: string; key: CryptoKey }
type Encrypted = { id: string; ciphertext: Blob | ArrayBuffer; iv: Uint8Array<ArrayBuffer> }
type Stored<T> = T | { id: string; packed: ArrayBuffer } | Encrypted
type Media = Pick<
  Artwork,
  'id' | 'blob' | 'rawSvg' | 'editState' | 'images' | 'references' | 'mask' | 'markup' | 'roles'
>
let database: Promise<IDBDatabase> | undefined
let unlocked: Session | undefined
let sessionVersion = 0
const encoder = new TextEncoder()
function db() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(galleryDatabase, 2)
    let blocked = false
    req.onblocked = () => {
      blocked = true
      database = undefined
      reject(Error(tr('请关闭旧版网站标签页并刷新后重试')))
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(summaries))
        req.result.createObjectStore(summaries, { keyPath: 'id' })
      req.result.createObjectStore(files, { keyPath: 'id' })
      req.result.createObjectStore(config)
    }
    req.onerror = () => {
      database = undefined
      reject(req.error)
    }
    req.onsuccess = () => {
      if (blocked) {
        req.result.close()
        return
      }
      req.result.onclose = () => {
        // A suspended browser may lose its IndexedDB connection.
        database = undefined
      }
      req.result.onversionchange = () => {
        req.result.close()
        database = undefined
      }
      resolve(req.result)
    }
  }))
}
async function get<T>(store: string, id: string) {
  const conn = await db()
  return new Promise<T>((resolve, reject) => {
    const req = conn.transaction(store).objectStore(store).get(id)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function state(): Promise<State> {
  return (await get<State | undefined>(config, 'state')) || { revision: 0 }
}
export function lockGallery() {
  sessionVersion++
  unlocked = undefined
}
export async function galleryLocked() {
  const { vault } = await state()
  return !!vault && vault !== unlocked?.vault
}
export async function galleryEncrypted() {
  return !!(await state()).vault
}
function session(s: State) {
  if (s.vault && unlocked?.vault !== s.vault) throw Error(tr('请先解锁作品库'))
  return s.vault ? unlocked : undefined
}
async function importSecret(secret: string) {
  const bytes = Uint8Array.from(atob(secret), (c) => c.charCodeAt(0))
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
export async function unlockGallery(password: string) {
  const version = sessionVersion
  const { vault } = await state()
  if (!vault) return
  const key = await importSecret(await unseal(vault, password))
  if (vault !== (await state()).vault || version !== sessionVersion) throw Error(tr('解锁操作已取消'))
  unlocked = { vault, key }
  window.dispatchEvent(new Event('gallery-unlocked'))
}

// Binary attachments are prefixed with their descriptor list, keeping the image bytes out of JSON.
export async function pack(data: object) {
  const parts: Blob[] = []
  const json = JSON.stringify(data, (_key, v) => {
    if (!(v instanceof Blob)) return v
    parts.push(v)
    return {
      attachment: parts.length - 1,
      type: v.type,
      size: v.size,
      name: v instanceof File ? v.name : undefined,
    }
  })
  const header = encoder.encode(json)
  const length = new ArrayBuffer(4)
  new DataView(length).setUint32(0, header.length)
  return new Blob([length, header, ...parts])
}
export async function unpack<T>(data: Blob): Promise<T> {
  const length = new DataView(await data.slice(0, 4).arrayBuffer()).getUint32(0)
  if (length > data.size - 4) throw Error(tr('文件不完整'))
  let offset = length + 4,
    index = 0
  const json = await data.slice(4, offset).text()
  const obj = JSON.parse(json, (_key, v) => {
    if (!v || typeof v !== 'object' || !Object.hasOwn(v, 'attachment')) return v
    if (
      v.attachment !== index++ ||
      !Number.isSafeInteger(v.size) ||
      v.size < 0 ||
      offset + v.size > data.size ||
      typeof v.type !== 'string'
    )
      throw Error(tr('图片附件不完整'))
    const blob = data.slice(offset, offset + v.size, v.type)
    offset += v.size
    return typeof v.name === 'string' ? new File([blob], v.name, { type: v.type }) : blob
  })
  if (offset !== data.size) throw Error(tr('文件结构错误'))
  return obj
}
async function encode<T extends { id: string }>(
  data: T,
  key: CryptoKey | undefined,
  store: string,
): Promise<Stored<T>> {
  // WebKit can reject native Blob/File objects in IndexedDB, notably in
  // private sessions. Write binary records and keep reading the original schema.
  const bytes = await (await pack(data)).arrayBuffer()
  if (!key) return { id: data.id, packed: bytes }
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(store + data.id) },
    key,
    bytes,
  )
  return { id: data.id, iv, ciphertext }
}
async function decode<T extends { id: string }>(
  data: Stored<T>,
  key: CryptoKey | undefined,
  store: string,
): Promise<T> {
  if (!('ciphertext' in data)) {
    if (key) throw Error(tr('加密状态已改变，请刷新'))
    if ('packed' in data) return unpack<T>(new Blob([data.packed]))
    return data
  }
  if (!key) throw Error(tr('请先解锁作品库'))
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: data.iv, additionalData: encoder.encode(store + data.id) },
    key,
    data.ciphertext instanceof Blob ? await data.ciphertext.arrayBuffer() : data.ciphertext,
  )
  return unpack<T>(new Blob([bytes]))
}

// Stage conversions before opening a single atomic write transaction. A racing tab cannot
// accidentally overwrite another vault or add plain records while encryption is changing.
type Pair = [Stored<Artwork>, Stored<Media>]
type Parked = { id: string; jobs: import('./useJobs').Job[] }
const waitingKey = 'waiting'
export async function parkJobs(jobs: Parked['jobs']) {
  if (!jobs.length || jobs.some((j) => j.state !== '等待')) throw Error(tr('只能暂存等待中的任务'))
  const s = await state(),
    vault = session(s)
  if (await get(config, waitingKey)) throw Error(tr('已有暂存队列，请先恢复或删除。'))
  const stored = await encode({ id: waitingKey, jobs }, vault?.key, config)
  session(s)
  await commit(s, [], [], undefined, false, false, stored)
}
async function parked(s: State) {
  const saved = await get<Stored<Parked>>(config, waitingKey)
  return saved && (await decode(saved, session(s)?.key, config))
}
export async function restoreJobs(scope: string, isCurrent = () => true) {
  const s = await state(),
    item = await parked(s)
  if (!isCurrent()) throw Error(tr('已锁定，取消恢复。'))
  if (!item) throw Error(tr('没有暂存的任务。'))
  if (item.jobs.some((j) => j.scope !== scope))
    throw Error(tr('这些任务属于其他部署或旧密钥，无法在当前项目提交。'))
  session(s)
  await commit(s, [], [], undefined, false, false, null)
  return item.jobs
}
export async function dropJobs() {
  const s = await state()
  session(s)
  await commit(s, [], [], undefined, false, false, null)
}

async function commit(
  s: State,
  pairs: [Stored<Artwork>, Stored<Media>?][],
  remove: string[] = [],
  rekey?: { vault?: string },
  clear = false,
  insertOnly = false,
  parkedJobs?: Stored<Parked> | null,
  tickets: { id: string; value?: Stored<Ticket>; add?: boolean }[] = [],
) {
  const conn = await db()
  return new Promise<void>((resolve, reject) => {
    const tx = conn.transaction([summaries, files, config], 'readwrite', {
      // A committed ticket can authorize removal of the only server copy.
      durability: tickets.length ? 'strict' : 'default',
    })
    const list = tx.objectStore(summaries)
    const media = tx.objectStore(files)
    const options = tx.objectStore(config)
    const check = options.get('state')
    check.onsuccess = () => {
      const current: State = check.result || { revision: 0 }
      if (
        !clear &&
        (current.vault !== s.vault ||
          current.epoch !== s.epoch ||
          ((rekey || parkedJobs !== undefined) && current.revision !== s.revision))
      ) {
        tx.abort()
        return
      }
      if (clear) options.clear()
      for (const { id, value, add } of tickets) {
        const name = ticketKey + id
        if (!value) options.delete(name)
        else if (add) options.add(value, name)
        else options.put(value, name)
      }
      if (parkedJobs === null) options.delete(waitingKey)
      else if (parkedJobs) options.put(parkedJobs, waitingKey)
      if (clear) {
        list.clear()
        media.clear()
      }
      for (const id of remove) {
        list.delete(id)
        media.delete(id)
      }
      for (const [item, content] of pairs) {
        if (insertOnly && content) {
          list.add(item)
          media.add(content)
        } else {
          list.put(item)
          if (content) media.put(content)
        }
      }
      options.put(
        {
          revision: current.revision + 1,
          epoch: clear ? current.revision + 1 : current.epoch,
          vault: rekey ? rekey.vault : current.vault,
        },
        'state',
      )
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || Error(tr('作品库已在其他页面更改，请刷新后重试')))
    tx.onabort = () => reject(tx.error || Error(tr('作品库已在其他页面更改，请刷新后重试')))
  })
}
export async function clearGallery() {
  await commit(await state(), [], [], {}, true)
  lockGallery()
}
export async function deleteGallery(ids: string[], temporary: Artwork[] = []) {
  const s = await state()
  const active = session(s)
  // A temporary batch is one server object. Keep its other images recoverable
  // and remember explicit deletions so they do not reappear after a reload.
  const receipts: Ticket[] = []
  const updates = []
  for (const id of new Set(temporary.map((a) => a.batchId))) {
    if (!id) continue
    const t = await readTicket(id)
    if (!t?.job) continue
    const deleted = temporary.filter((a) => a.batchId === id).map((a) => a.id)
    const omitted = [...new Set([...(t.omitted ?? []), ...deleted])]
    const all = omitted.length >= t.job.draft.settings.n
    const next = all ? { ...t, job: undefined, saved: [] } : { ...t, omitted }
    if (all) receipts.push(next)
    updates.push({ id, value: await encode(next, active?.key, ticketKey) })
  }
  if (active !== session(s)) throw Error(tr('请先解锁作品库'))
  await commit(
    s,
    [],
    ids,
    updates.length ? { vault: s.vault } : undefined,
    false,
    false,
    undefined,
    updates,
  )
  return receipts
}
export async function fullArtwork(item: Artwork): Promise<Artwork> {
  if (!item.lazy) return item
  const key = session(await state())?.key
  const row = await get<Stored<Media>>(files, item.id)
  if (!row) throw Error(tr('无法读取原图，请刷新后重试'))
  const media = await decode(row, key, files)
  return { ...item, ...media, thumb: item.blob, lazy: false }
}
export async function imageElement(blob: Blob) {
  const img = new Image()
  const url = URL.createObjectURL(blob)
  img.src = url
  try {
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}
export async function makeThumbnail(blob: Blob): Promise<{ thumb: Blob; actualSize: string }> {
  const img = await imageElement(blob)
  const w = img.naturalWidth,
    h = img.naturalHeight
  const scale = Math.min(1, 400 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  const thumb = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error(tr('缩略图生成失败')))), 'image/webp', 0.78),
  )
  return { thumb, actualSize: w + 'x' + h }
}
export const galleryOptions = {
  references: galleryDatabase + ':save-references',
  state: galleryDatabase + ':save-state',
}
function enabled(option: string) {
  try {
    return localStorage.getItem(option) === 'on'
  } catch {
    return false
  }
}
async function split(
  item: Artwork,
  key?: CryptoKey,
  include = true,
  thumbnails?: Map<string, { thumb: Blob; actualSize?: string }>,
): Promise<Pair> {
  const full = await fullArtwork(item)
  const { blob, rawSvg, editState, images, references, roles, mask, markup, thumb, ...rest } = full
  const reduced = thumb ? { thumb, actualSize: full.actualSize } : await makeThumbnail(blob)
  thumbnails?.set(item.id, reduced)
  const index: Artwork = {
    ...rest,
    lazy: true,
    blob: reduced.thumb,
    bytes: blob.size,
    actualSize: reduced.actualSize,
  }
  const payload: Media = { id: item.id, blob, rawSvg }
  if (include || enabled(galleryOptions.references))
    Object.assign(payload, { images, references, roles, mask, markup })
  if (include || enabled(galleryOptions.state)) payload.editState = editState
  return [await encode(index, key, summaries), await encode(payload, key, files)]
}
export async function saveGallery(items: Artwork[], include = false, ticket?: Ticket) {
  const thumbnails = new Map<string, { thumb: Blob; actualSize?: string }>()
  if (!items.length) return thumbnails
  const s = await state()
  const active = session(s)
  const rows: Pair[] = []
  for (const item of items) rows.push(await split(item, active?.key, include, thumbnails))
  if (active !== session(s)) throw Error(tr('请先解锁作品库'))
  // Persist the acknowledgement in the same transaction as the original files.
  // A crash or a second tab cannot turn a partial save into a server deletion.
  const receipt = ticket && { ...ticket, job: undefined, saved: items.map((item) => item.id) }
  const updates = receipt ? [{ id: receipt.id, value: await encode(receipt, active?.key, ticketKey) }] : []
  if (active !== session(s)) throw Error(tr('请先解锁作品库'))
  await commit(s, rows, [], undefined, false, true, undefined, updates)
  return thumbnails
}
// For light edits (favorites / labels), preserve existing attachments and storage preferences.
export async function labelGallery(items: Artwork[]) {
  if (!items.length) return
  const s = await state()
  const key = session(s)?.key
  const edits: [Stored<Artwork>, Stored<Media>?][] = []
  for (const item of items) {
    const row = await get<Stored<Artwork>>(summaries, item.id)
    if (!row) throw Error(tr('作品已删除'))
    const original = await decode(row, key, summaries)
    const { title, folder, starred, tags } = item
    const index = { ...original, title, folder, starred, tags }
    if (!index.lazy) edits.push(await split(index, key))
    else edits.push([await encode(index, key, summaries)])
  }
  await commit(s, edits, [], { vault: s.vault })
}
export async function readGallery(): Promise<Artwork[]> {
  const s = await state()
  if (s.vault && s.vault !== unlocked?.vault) return []
  const key = session(s)?.key
  const conn = await db()
  // Only cursor over lightweight summaries. Legacy records remain readable and are
  // converted to thumbnails as they are encountered, without rewriting the entire DB at once.
  const rows = await new Promise<Stored<Artwork>[]>((resolve, reject) => {
    const all: Stored<Artwork>[] = []
    const req = conn.transaction(summaries).objectStore(summaries).openCursor()
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) {
        resolve(all)
        return
      }
      all.push(cursor.value)
      cursor.continue()
    }
    req.onerror = () => reject(req.error)
  })
  const output: Artwork[] = []
  let revision = s.revision
  for (const row of rows) {
    const item = await decode(row, key, summaries)
    if (!item.lazy) {
      try {
        const pair = await split(item, key)
        await commit({ ...s, revision }, [pair], [], { vault: s.vault })
        revision++
        output.push(await decode(pair[0], key, summaries))
        continue
      } catch {
        /* leave the original accessible even if disk space is low */
      }
    }
    output.push(item)
  }
  session(s)
  return output.sort((a, b) => b.created - a.created)
}
export async function setGalleryPassword(password: string | null) {
  const version = sessionVersion
  let next: Session | undefined
  if (password !== null) {
    if (password.length < 8) throw Error(tr('口令至少需要 8 个字符'))
    const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    next = { vault: await seal(secret, password), key: await importSecret(secret) }
  }
  const s = await state()
  session(s)
  const items = await readGallery()
  const pairs: Pair[] = []
  for (const item of items) pairs.push(await split(item, next?.key, true))
  session(s)
  if (version !== sessionVersion) throw Error(tr('加密操作已取消'))
  const waiting = await parked(s)
  const nextJobs = waiting ? await encode(waiting, next?.key, config) : undefined
  session(s)
  const tickets = await Promise.all(
    (await readTickets()).map(async (t) => ({ id: t.id, value: await encode(t, next?.key, ticketKey) })),
  )
  if (version !== sessionVersion) throw Error(tr('加密操作已取消'))
  await commit(s, pairs, [], { vault: next?.vault }, false, false, nextJobs, tickets)
  if (version === sessionVersion) unlocked = next
}
export function bytesText(bytes: number) {
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + ' GB'
  if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(2) + ' MB'
  return Math.ceil(bytes / 1024) + ' KB'
}

// Keep recovery data under the same vault key and revision checks as the gallery.
// No queue data or bearer tickets are included in artwork exports.
const ticketKey = 'background/'
export type Ticket = {
  id: string
  scope: string
  secret: string
  started: number
  job?: import('./useJobs').Job
  saved?: string[]
  omitted?: string[]
}
export async function saveTicket(ticket: Ticket) {
  const s = await state()
  const active = session(s)
  const value = await encode(ticket, active?.key, ticketKey)
  if (active !== session(s)) throw Error(tr('请先解锁作品库'))
  await commit(s, [], [], undefined, false, false, undefined, [{ id: ticket.id, value, add: true }])
}
export async function dropTicket(id: string) {
  const s = await state()
  session(s)
  await commit(s, [], [], undefined, false, false, undefined, [{ id }])
}
export async function readTicket(id: string) {
  const s = await state()
  const data = await get<Stored<Ticket>>(config, ticketKey + id)
  return data && decode(data, session(s)?.key, ticketKey)
}
export async function readTickets() {
  const s = await state()
  const conn = await db()
  const rows = await new Promise<Stored<Ticket>[]>((resolve, reject) => {
    const request = conn
      .transaction(config)
      .objectStore(config)
      .getAll(IDBKeyRange.bound(ticketKey, ticketKey + '\uffff'))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const out: Ticket[] = []
  for (const row of rows) out.push(await decode(row, session(s)?.key, ticketKey))
  return out
}
