import { chromium, webkit } from 'playwright-core'
import { createServer, mockProvider, login } from './site.mjs'
import { memoryStore } from './store.mjs'
import { consume } from '../server/jobs.mjs'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

const useWebkit = process.env.WEBUI_WEBKIT === '1'
const port = useWebkit ? 5192 : 5191,
  origin = 'http://127.0.0.1:' + port
const root = fileURLToPath(new URL('../', import.meta.url))
const store = memoryStore(),
  workers = [],
  seen = [],
  errors = [],
  calls = []
let png, browser, page
const vite = await createServer(
  {
    root,
    cacheDir: root + 'node_modules/.resume-cache-' + port,
    server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
    logLevel: 'error',
  },
  (req, transport, env) => {
    const op = new URL(req.url).searchParams.get('op')
    if (!req.headers.get('cookie')?.includes('image-session=')) errors.push('missing session at server')
    seen.push(op)
    return {
      ...store,
      async publish(message, options) {
        const n = store.messages.length
        await store.publish(message, options)
        if (message.task === 'run' && n !== store.messages.length)
          workers.push(() => consume(message, env, store, transport))
      },
    }
  },
)
const state = () =>
  [...store.rows.values()].filter((v) => typeof v.data === 'string').map((v) => JSON.parse(v.data).state)
const button = (name, container = page) =>
  container.getByRole('button', { name, exact: typeof name === 'string' })
async function click(name, container) {
  await button(name, container).first().tap()
}
async function until(ok) {
  for (let i = 0; i < 150; i++) {
    if (ok()) return
    await wait(70)
  }
  throw Error('did not converge ' + JSON.stringify({ states: state(), seen, calls: calls.length }))
}
async function submit(prompt) {
  await page.locator('#prompt').fill(prompt)
  await click(/生成图像/)
  await page.getByText(/后台已接收/).waitFor()
}
const galleryCount = () =>
  page.evaluate(async () => (await (await import('/src/gallery.ts')).readGallery()).length)
const assertFit = async () => {
  assert(
    await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('dialog[open]')].every(
        (e) => e.scrollWidth <= e.clientWidth + 1,
      ),
    ),
  )
}
async function shot(name) {
  if (process.env.WEBUI_SHOTS)
    await page.screenshot({ path: process.env.WEBUI_SHOTS + '/' + name + '.png' })
}
try {
  await vite.listen()
  browser = useWebkit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({
        channel: 'chrome',
        headless: true,
        args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
      })
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
    acceptDownloads: true,
    serviceWorkers: 'block',
  })
  context.setDefaultTimeout(15000)
  await mockProvider(context, origin, errors, async (req, url) => {
    calls.push({ path: url.pathname, id: req.headers.get('x-client-request-id') })
    const body = await req.json()
    assert(!body.stream)
    return Response.json(
      { data: Array.from({ length: body.n ?? 1 }, () => ({ b64_json: png })) },
      { headers: { 'x-request-id': 'req_test' } },
    )
  })
  await context.addInitScript(() => {
    window.shares = []
    window.locks = 0
    window.releases = 0
    Object.defineProperties(navigator, {
      canShare: { configurable: true, value: (data) => data.files?.[0] instanceof File && !window.noShare },
      share: {
        configurable: true,
        value: async (data) => {
          const { name, size, type } = data.files[0]
          window.shares.push({
            name,
            size,
            type,
            keys: Object.keys(data),
            active: navigator.userActivation.isActive,
          })
          if (window.cancelShare) throw new DOMException('Cancel', 'AbortError')
        },
      },
      wakeLock: {
        configurable: true,
        value: {
          request: async () => {
            window.locks++
            return {
              release: async () => {
                window.releases++
              },
            }
          },
        },
      },
    })
  })
  const open = async () => {
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('dialog', (d) => (d.type() === 'confirm' ? d.dismiss() : d.accept()))
    await p.goto(origin)
    return p
  }
  page = await open()
  await login(page)
  png = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 3840
    c.height = 2160
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#06735a'
    ctx.fillRect(0, 0, c.width, c.height)
    return c.toDataURL().split(',')[1]
  })
  await click('访问与设置')
  const toggle = () => page.getByRole('checkbox', { name: '后台生成' })
  assert(await toggle().isChecked())
  const awake = page.getByRole('checkbox', { name: '生成时保持屏幕常亮' })
  assert(!(await awake.isChecked()))
  await awake.check()
  await assertFit()
  await shot('mobile-background-settings')
  await click('关闭', page.locator('dialog[open]'))
  await submit('job completed after closing phone')
  await page.waitForFunction(() => window.locks === 1)
  await page.locator('.waiting').scrollIntoViewIfNeeded()
  await shot('mobile-accepted')
  await page.close()
  await Promise.allSettled([workers[0](), workers[0]()])
  assert.equal(calls.length, 1)
  assert.deepEqual(state(), ['done'])
  page = await open()
  await page.locator('.resultbar').waitFor()
  await until(() => state()[0] === 'saved')
  assert.equal(await galleryCount(), 1)
  assert.equal(store.rows.size, 1)
  assert.equal(seen.filter((x) => x === 'generate').length, 1)
  assert.equal(
    await page.evaluate(async () => (await (await import('/src/gallery.ts')).readTickets()).length),
    0,
  )
  await assertFit()
  await page.locator('.resultbar').scrollIntoViewIfNeeded()
  await shot('mobile-gallery-action')
  console.log('Closed page, worker redelivery, auto-recovery and local commit before remote cleanup OK')

  await click('保存到相册')
  await page.locator('.photo-original').waitFor()
  await page.waitForFunction(() => document.querySelector('.photo-original').naturalWidth === 3840)
  await page.locator('.photo-original').evaluate((el) => el.decode())
  await assertFit()
  await shot('mobile-photo-save')
  await page.evaluate(() => {
    window.cancelShare = true
  })
  await click('打开系统分享')
  await page.evaluate(() => {
    window.cancelShare = false
  })
  await click('打开系统分享')
  const shares = await page.evaluate(() => window.shares)
  assert.equal(shares.length, 2)
  for (const share of shares) {
    assert.deepEqual(share.keys, ['files'])
    assert.equal(share.type, 'image/png')
    assert.equal(share.size, Buffer.from(png, 'base64').length)
    assert(share.active)
    assert(!share.name.includes('completed'))
  }
  await click('关闭', page.locator('dialog[open]'))
  await click('放大图像')
  const viewer = page.getByRole('dialog', { name: '作品详情' })
  await click('保存到相册', viewer)
  await page.getByRole('dialog', { name: '保存到相册' }).waitFor()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.photo-original')?.naturalWidth === 3840)
  await click('关闭', page.getByRole('dialog', { name: '保存到相册' }))
  await click('关闭', viewer)
  await page.evaluate(() => {
    window.noShare = true
  })
  await click('作品库')
  await click('保存到相册', page.locator('.album'))
  await page.getByText(/长按上图，选择/).waitFor()
  assert.equal(await button('打开系统分享').count(), 0)
  const download = page.waitForEvent('download')
  await click('下载原文件')
  assert.match((await download).suggestedFilename(), /\.png$/)
  await click('关闭', page.locator('dialog[open]'))
  await click('创作台')
  console.log('4K file share under user activation, cancel, Photos fallback and original download OK')
  await submit('refresh with two tabs')
  await page.reload()
  const other = await open()
  await page.getByText(/后台已接收/).waitFor()
  await other.getByText(/后台已接收/).waitFor()
  assert.equal(seen.filter((x) => x === 'generate').length, 2)
  await workers[1]()
  for (const p of [page, other]) await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await until(() => state()[1] === 'saved')
  await other.close()
  await page.bringToFront()
  assert.equal(await galleryCount(), 2)
  assert.equal(calls.length, 2)
  await page.reload()
  await page.locator('#prompt').waitFor()
  await submit('offline reconnect')
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(() => window.releases > 0)
  await page.evaluate(() => {
    delete document.visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(() => window.locks >= 2)
  await context.setOffline(true)
  await workers[2]()
  assert.equal(state()[2], 'done')
  await context.setOffline(false)
  await page.locator('.resultbar').waitFor()
  await until(() => state()[2] === 'saved')
  assert.equal(await galleryCount(), 3)
  await page.waitForFunction(() => window.releases > 0)
  console.log('Two tabs, refresh, offline reconnect, stable IDs and wake lock release OK')
  await submit('stop waiting')
  await click('停止等待')
  await button(/任务队列/)
    .first()
    .tap()
  await button('查询原任务').waitFor()
  await workers[3]()
  await click('查询原任务')
  await until(() => state()[3] === 'saved')
  await click('关闭', page.locator('dialog[open]'))
  assert.equal(await galleryCount(), 4)
  assert.equal(calls.length, 4)
  await page.route(
    '**/api/jobs?op=generate',
    async (route) => {
      await route.fetch()
      await route.abort('failed')
    },
    { times: 1 },
  )
  await submit('lost submit acknowledgement')
  await workers[4]()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await until(() => state()[4] === 'saved')
  assert.equal(calls.length, 5)
  assert.equal(seen.filter((v) => v === 'generate').length, 5)
  console.log('Stopped polling, manual retrieval and lost submission response OK')
  await page.evaluate(async () => (await import('/src/gallery.ts')).setGalleryPassword('test-only-vault'))
  await submit('encrypted photo prompt')
  await page.close()
  await workers[5]()
  page = await open()
  await page
    .getByText(/请解锁作品库并允许本机存储/)
    .first()
    .waitFor()
  assert.equal(state()[5], 'done')
  await click('作品库')
  await click('解锁作品库')
  await page.getByPlaceholder('至少 8 位，请使用独立口令').fill('test-only-vault')
  await click('解锁')
  await until(() => state()[5] === 'saved')
  assert.equal(await galleryCount(), 6)
  await click('创作台')
  await click('访问与设置')
  await toggle().uncheck()
  await click('关闭', page.locator('dialog[open]'))
  await page.locator('#prompt').fill('foreground')
  await click(/生成图像/)
  await page.locator('.resultbar').waitFor()
  await until(() => calls.length === 7)
  assert.equal(seen.filter((v) => v === 'generate').length, 6)
  assert.equal(new Set(calls.map((v) => v.id)).size, 7)
  assert.deepEqual(errors, [])
  console.log('Locked vault, automatic retrieval on unlock and foreground switch OK')
  await page.waitForFunction(
    async () => (await (await import('/src/gallery.ts')).readGallery()).length === 7,
  )
  await page.evaluate(async () => (await import('/src/gallery.ts')).setGalleryPassword(null))
  await click('访问与设置')
  await toggle().check()
  await click('关闭', page.locator('dialog[open]'))
  await page.locator('#prompt').fill('transaction interrupted')
  await page.locator('button.generate').evaluate((el) => {
    el.click()
    el.click()
  })
  await page.getByText(/后台已接收/).waitFor()
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      const request = add.apply(this, args)
      if (this.name === 'gallery-files') request.addEventListener('success', () => this.transaction.abort())
      return request
    }
  })
  await workers[6]()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.getByText(/检查存储空间或解锁作品库|暂未写入作品库/).waitFor()
  assert.equal(state()[6], 'done')
  assert.equal(await galleryCount(), 7)
  assert.equal(
    await page.evaluate(
      async () => (await (await import('/src/gallery.ts')).readTickets()).filter((t) => !t.saved).length,
    ),
    1,
  )
  assert.equal(seen.filter((v) => v === 'generate').length, 7)
  await context.clearCookies()
  await page.reload()
  await login(page)
  await until(() => state()[6] === 'saved')
  assert.equal(await galleryCount(), 8)
  assert.equal(calls.length, 8)
  console.log(
    'Double tap, aborted local save, private result retained and retrieved upon re-authentication OK',
  )
  let ackLost = false
  await page.route(
    '**/api/jobs?op=ack',
    (r) => {
      ackLost = true
      return r.abort()
    },
    { times: 1 },
  )
  await submit('lost cleanup acknowledgement')
  await workers[7]()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await until(() => ackLost)
  await page.waitForFunction(
    async (id) =>
      (await (await import('/src/gallery.ts')).readTickets()).some((t) => t.id === id && t.saved),
    calls.at(-1).id,
  )
  assert.equal(state()[7], 'done')
  assert.equal(await galleryCount(), 9)
  const before = seen.filter((v) => v === 'result').length
  await page.reload()
  await until(() => state()[7] === 'saved')
  assert.equal(await galleryCount(), 9)
  assert.equal(seen.filter((v) => v === 'result').length, before)
  assert.equal(calls.length, 9)
  console.log(
    'Lost cleanup acknowledgement retries deletion without another result or generation request OK',
  )
  await click('作品库')
  await page.getByRole('checkbox', { name: '在本机保存新作品及提示词' }).uncheck()
  await click('创作台')
  await page.getByRole('combobox', { name: '生成数量' }).selectOption('2')
  await submit('temporary-only')
  await workers[8]()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.getByText(/本机保存已关闭/).waitFor()
  assert.equal(state()[8], 'done')
  assert.equal(await galleryCount(), 9)
  const prompts = await page.evaluate(async () =>
    (await (await import('/src/gallery.ts')).readTickets()).map((t) => t.job?.draft.prompt),
  )
  assert(!prompts.includes('temporary-only'))
  assert.equal(calls.length, 10)
  assert.deepEqual(errors, [])
  console.log('Gallery opt-out keeps unacknowledged result and omits prompt from ticket OK')
  await click('删除作品')
  await click('确认删除')
  await button('确认删除').waitFor({ state: 'hidden' })
  assert.equal(state()[8], 'done')
  await page.reload()
  await page.getByText(/本机保存已关闭/).waitFor()
  await click('作品库')
  const temporary = page.locator('.album .tile').filter({ hasText: '未保存' })
  await temporary.first().waitFor()
  assert.equal(await temporary.count(), 1)
  await click('删除', temporary)
  await click('确认删除')
  await until(() => state()[8] === 'saved')
  assert.equal(calls.length, 10)
  assert.equal(await galleryCount(), 9)
  console.log('Deleting one temporary image preserves only its sibling, deleting both cleans the batch OK')

  const formats = await page.evaluate(async () => {
    const { defaults, saveGallery, staticImage } = await import('/src/studio.ts')
    const c = document.createElement('canvas')
    c.width = 320
    c.height = 215
    c.getContext('2d').fillRect(0, 0, c.width, c.height)
    const raw = new Blob(
      [
        '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="215"><script>alert(1)</script><circle cx="100" cy="80" r="70" fill="navy"/></svg>',
      ],
      { type: 'image/svg+xml' },
    )
    const files = {
      jpeg: await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg')),
      gif: new Blob(
        [Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='), (v) => v.charCodeAt(0))],
        { type: 'image/gif' },
      ),
      webp: await (await fetch('/examples/glass.webp')).blob(),
      svg: await staticImage(raw),
    }
    await saveGallery(
      Object.entries(files).map(([fmt, blob]) => ({
        id: crypto.randomUUID(),
        prompt: 'private-test-' + fmt,
        created: Date.now(),
        blob,
        rawSvg: fmt === 'svg' ? raw : undefined,
        edited: false,
        starred: false,
        settings: { ...defaults, output_format: fmt },
      })),
    )
    return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.size]))
  })
  await page.reload()
  await click('作品库')
  for (const [format, expected, width, height] of [
    ['jpeg', 'jpeg', 320, 215],
    ['gif', 'gif', 1, 1],
    ['webp', 'png', 1586, 992],
    ['svg', 'png', 320, 215],
  ]) {
    const tile = page.locator('.tile').filter({ hasText: 'private-test-' + format })
    await click('保存到相册', tile)
    const preview = page.locator('.photo-original')
    await preview.waitFor()
    const dims = await preview.evaluate(async (img) => {
      await img.decode()
      return [img.naturalWidth, img.naturalHeight]
    })
    assert.deepEqual(dims, [width, height])
    await assertFit()
    await click('打开系统分享')
    const share = await page.evaluate(() => window.shares.at(-1))
    assert.equal(share.type, 'image/' + expected)
    assert(share.active && !share.name.includes('private-test'))
    if (format === expected) assert.equal(share.size, formats[format])
    else {
      await page.getByText(/相册使用 PNG 副本/).waitFor()
      if (format === 'webp') await shot('mobile-photo-webp')
    }
    await click('关闭', page.locator('dialog[open]'))
  }
  assert.deepEqual(errors, [])
  assert.equal(calls.length, 10)
  console.log('Full-size JPEG and GIF files, WebP and sanitized SVG converted to PNG for Photos OK')
} catch (e) {
  console.log({ seen, states: state(), calls: calls.length, errors })
  if (page && !page.isClosed()) {
    console.log((await page.locator('body').innerText()).slice(-650))
    await shot('mobile-recovery-error')
  }
  throw e
} finally {
  await browser?.close()
  await vite.close()
}
