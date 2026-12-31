import { chromium } from 'playwright-core'
import { createServer } from './site.mjs'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../', import.meta.url))
const port = 5238,
  origin = 'http://127.0.0.1:' + port
const fixture = `
import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import './styles.css'
import * as g from './gallery'
import * as album from './album'
import * as tools from './artTools'
import {defaults,samples,staticImage} from './studio'
import Library,{useArtwork} from './Library'
import Viewer from './Viewer'
window.tools={...tools,...g,...album,defaults,staticImage}
function App(){
 const [items,setItems]=useState(null)
 const [keep,setKeep]=useState(true)
 const [id,open]=useState()
 const item=useArtwork(items?.find(a=>a.id===id),console.log)
 window.fixture={items,setItems,open}
 if(!items)return null
 return <main className="container">
  <Library items={items} setItems={setItems} keep={keep} setKeep={setKeep} unsaved={[]} notify={console.log} open={open} onUse={f=>window.chosen=f.length} onHome={()=>{}} advanced/>
  {item&&<Viewer item={item} items={items} sample={samples[0]} onClose={()=>open(undefined)} onSelect={open} actions={null} advanced notify={console.log} step={()=>{}}/>}
 </main>
}
createRoot(document.getElementById('root')).render(<App/>)
`
const server = await createServer({
  root,
  cacheDir: root + 'node_modules/.portfolio-cache',
  plugins: [
    {
      name: 'portfolio-test',
      enforce: 'pre',
      load(id) {
        if (id === root + 'src/entry.tsx') return fixture
      },
    },
  ],
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
  logLevel: 'error',
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  for (const width of [1440, 375, 320]) {
    const mobile = width < 500
    const c = await browser.newContext({
      viewport: { width, height: 830 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
      acceptDownloads: true,
    })
    const page = await c.newPage()
    const errors = []
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('dialog', (d) => d.accept())
    await c.route('**/*', (r) => {
      if (new URL(r.request().url()).origin === origin) return r.continue()
      errors.push(r.request().url())
      return r.abort()
    })
    const b = (name) => page.getByRole('button', { name, exact: true })
    const click = async (name) => (mobile ? b(name).first().tap() : b(name).first().click())
    const fit = async (label) => {
      const dims = await page.evaluate(() => {
        const e = document.querySelector('dialog[open]') || document.documentElement
        return [e.scrollWidth, e.clientWidth]
      })
      assert(dims[0] <= dims[1] + 1, label + ' overflow ' + dims)
    }
    async function file(label) {
      const downloaded = page.waitForEvent('download')
      await click(label)
      const d = await downloaded
      return readFile(await d.path())
    }
    try {
      await page.goto(origin)
      await page.waitForFunction(() => !!window.fixture)
      const tests = await page.evaluate(async () => {
        const t = window.tools
        const canvas = document.createElement('canvas')
        canvas.width = 800
        canvas.height = 640
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = 'navy'
        ctx.fillRect(0, 0, 400, 640)
        const png = await t.canvasBlob(canvas)
        const ref = new File([png], 'input.png', { type: 'image/png' })
        const now = Date.now()
        const art = {
          id: 'parent',
          created: now,
          prompt: 'SecretPine',
          blob: png,
          settings: t.defaults,
          starred: false,
          edited: false,
        }
        // Exercise the deployed v1 schema before the gallery is touched in this context.
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('gpt-image-webui', 1)
          req.onupgradeneeded = () => req.result.createObjectStore('gallery', { keyPath: 'id' })
          req.onerror = () => reject(req.error)
          req.onsuccess = () => {
            const db = req.result
            const tx = db.transaction('gallery', 'readwrite')
            tx.objectStore('gallery').put(art)
            tx.oncomplete = () => {
              db.close()
              resolve()
            }
          }
        })
        const initial = await t.readGallery()
        if (!(initial[0].bytes === png.size && initial[0].blob.type === 'image/webp'))
          throw Error('Original was not separated from thumbnail')
        const svg = new Blob(
          [
            '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="130"><script>alert(1)</script><path fill="#FF0000" d="M0,0 L100,100 L0,100Z"/></svg>',
          ],
          { type: 'image/svg+xml' },
        )
        const gif = new Blob(
          [
            Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='), (c) =>
              c.charCodeAt(0),
            ),
          ],
          { type: 'image/gif' },
        )
        const entry = {
          ...art,
          id: 'child',
          parentId: art.id,
          created: now + 1,
          prompt: 'SecretCloud',
          references: [ref, 'file-12345'],
          images: [ref],
          mask: ref,
          editState: 'test-state',
          edited: true,
          meta: {
            requestId: 'test-request',
            model: 'example',
            usage: { input_tokens: 20, output_tokens: 89, total_tokens: 109 },
          },
        }
        await Promise.all([
          t.saveGallery([entry], true),
          t.saveGallery([
            {
              ...art,
              id: 'svg',
              prompt: 'SVG',
              blob: await t.staticImage(svg),
              rawSvg: svg,
              settings: { ...t.defaults, output_format: 'svg' },
            },
          ]),
          t.saveGallery([
            {
              ...art,
              id: 'gif',
              prompt: 'GIF',
              blob: gif,
              settings: { ...t.defaults, output_format: 'gif' },
            },
          ]),
          t.saveGallery([{ ...entry, id: 'private', prompt: 'unsaved refs' }]),
        ])
        const list = await t.readGallery()
        const priv = await t.fullArtwork(list.find((a) => a.id === 'private'))
        await t.deleteGallery(['private'])
        const copy = await t.readGallery()
        const backup = await t.backup(await t.readGallery())
        const [child] = await t.restoreBackup(backup, [])
        if ((await t.restoreBackup(backup, copy)).length) throw Error('Backup import duplicated rows')
        let bad = false
        try {
          await t.restoreBackup(backup.slice(0, -2), [])
        } catch {
          bad = true
        }
        const record = await t.fullArtwork((await t.readGallery()).find((a) => a.id === 'child'))
        await t.parkJobs([
          {
            id: 'pending-test',
            scope: 'test',
            state: '等待',
            draft: {
              prompt: 'private reference',
              images: [new File(['abc'], 'input.png', { type: 'image/png' })],
            },
          },
        ])
        await t.setGalleryPassword('demo-portable-pass')
        // Legacy vaults stored ciphertext in a Blob. The reader must accept
        // both the old records and the new WebKit-compatible binary records.
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('gpt-image-webui')
          req.onsuccess = () => {
            const db = req.result
            const tx = db.transaction(['gallery', 'gallery-files'], 'readwrite')
            for (const name of ['gallery', 'gallery-files']) {
              const target = tx.objectStore(name)
              const row = target.get('child')
              row.onsuccess = () =>
                target.put({ ...row.result, ciphertext: new Blob([row.result.ciphertext]) })
            }
            tx.oncomplete = () => {
              db.close()
              resolve()
            }
            tx.onabort = () => reject(tx.error)
          }
          req.onerror = () => reject(req.error)
        })
        t.lockGallery()
        const locked = await t.readGallery()
        let wrong = false,
          blocked = false
        try {
          await t.unlockGallery('wrong-pass')
        } catch {
          wrong = true
        }
        try {
          await t.saveGallery([art])
        } catch {
          blocked = true
        }
        const stored = await new Promise((resolve, reject) => {
          const req = indexedDB.open('gpt-image-webui')
          req.onsuccess = () => {
            const db = req.result
            const load = db.transaction('gallery').objectStore('gallery').get('child')
            load.onsuccess = () => {
              resolve(Object.keys(load.result).sort())
              db.close()
            }
          }
          req.onerror = () => reject(req.error)
        })
        await t.unlockGallery('demo-portable-pass')
        let refused = false
        try {
          await t.restoreJobs('wrong')
        } catch {
          refused = true
        }
        const parked = await t.restoreJobs('test')
        if (!refused || parked.length !== 1 || (await parked[0].draft.images[0].text()) !== 'abc')
          throw Error('queue rekey or scope lost')
        const unlocked = await t.readGallery()
        const full = await t.fullArtwork(unlocked.find((a) => a.id === 'child'))
        const alpha = await t.alphaStats(full.blob)
        window.fixture.setItems(unlocked)
        return [
          initial.length,
          initial[0].lazy,
          list.length,
          !priv.editState && !priv.images && !priv.references && !priv.mask,
          child.prompt,
          bad,
          record.references[0].name,
          locked.length,
          wrong,
          blocked,
          stored,
          unlocked.length,
          full.editState,
          full.mask.name,
          full.blob.size === png.size,
          alpha.empty === 400 * 640,
        ]
      })
      assert.deepEqual(tests, [
        1,
        true,
        5,
        true,
        'SecretCloud',
        true,
        'input.png',
        0,
        true,
        true,
        ['ciphertext', 'id', 'iv'],
        4,
        'test-state',
        'input.png',
        true,
        true,
      ])
      console.log(
        width,
        'migration, concurrent saves, private inputs, hydration, archive, encrypted lock and alpha OK',
      )
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('.tileimg img')].length === 4 &&
          [...document.querySelectorAll('.tileimg img')].every((i) => i.naturalWidth > 0),
      )
      await fit('gallery')
      if (process.env.ART_SHOTS)
        await page.screenshot({ path: root + 'node_modules/.portfolio-cache/album-' + width + '.png' })
      await click('筛选')
      await fit('filters')
      await click('整理作品')
      await page.getByPlaceholder('默认使用提示词').fill('山海')
      await page.getByPlaceholder('输入文件夹名称').fill('春天')
      await page.getByPlaceholder('使用逗号分隔').fill('动物,植物')
      await click('保存')
      await page.getByText('山海', { exact: true }).waitFor()
      await page.getByLabel('筛选文件夹').selectOption('春天')
      assert.equal(await page.locator('.tile').count(), 1)
      await page.getByLabel('筛选标签').selectOption('植物')
      assert.equal(await page.locator('.tile').count(), 1)
      await click('重置筛选')
      await click('多选')
      await click('选择作品')
      const zip = await file('下载 ZIP')
      assert.equal(Object.keys(unzipSync(zip)).length, 1)
      await click('作为参考图')
      await page.waitForFunction(() => window.chosen === 1)
      await click('退出多选')
      await click('查看作品')
      await page.getByText(/800 × 640 px/).waitFor()
      if (process.env.ART_SHOTS)
        await page.screenshot({ path: root + 'node_modules/.portfolio-cache/detail-' + width + '.png' })
      assert(
        await page
          .locator('.art-bar>.row')
          .first()
          .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      )
      await click('生成信息')
      await page.getByText('test-request', { exact: true }).waitFor()
      await fit('metadata')
      await click('对比')
      await click('并排')
      await fit('split')
      await click('按住查看')
      await click('滑动')
      await click('结束')
      if (!mobile) {
        await click('全屏查看')
        await b('退出全屏').waitFor()
        await click('退出全屏')
        await b('全屏查看').waitFor()
      }
      await click('原始尺寸')
      await click('放大')
      const area = await page.locator('.art-stage').boundingBox()
      const imageBefore = await page.locator('.art-plane').first().boundingBox()
      const x = area.x + area.width / 2,
        y = area.y + area.height / 2
      await page.mouse.move(x, y)
      if (!mobile) {
        await page.mouse.down()
        await page.mouse.move(x + 40, y + 32)
        await page.mouse.up()
        const imageAfter = await page.locator('.art-plane').first().boundingBox()
        assert(
          Math.abs(imageAfter.x - imageBefore.x - 40) < 1 &&
            Math.abs(imageAfter.y - imageBefore.y - 32) < 1,
        )
        await page.mouse.wheel(0, 80)
        await page.waitForFunction(
          (w) => document.querySelector('.art-plane').getBoundingClientRect().width < w,
          imageAfter.width,
        )
      } else {
        const touch = await c.newCDPSession(page)
        const spread = (span) => [
          { x: x - span, y, id: 1 },
          { x: x + span, y, id: 2 },
        ]
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: spread(20) })
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: spread(55) })
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await page.waitForFunction(
          (w) => document.querySelector('.art-plane').getBoundingClientRect().width > w,
          imageBefore.width,
        )
        await touch.detach()
      }
      await click('适应窗口')
      await click('版本历史')
      assert.equal(await page.locator('.art-tree button').count(), 2)
      await click('裁切与导出')
      await click('1:1')
      await fit('crop')
      const square = await file('导出图片')
      assert.equal(square.readUInt32BE(16), 640)
      assert.equal(square.readUInt32BE(20), 640)
      await click('关闭')
      await page.getByRole('searchbox').fill('svg')
      await click('查看作品')
      await click('SVG 源码')
      const code = page.getByLabel('SVG 源码', { exact: true })
      await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('path'))
      assert(!(await code.inputValue()).includes('script'))
      await page.getByLabel('新的颜色').fill('#ccaaff')
      assert((await file('下载配色版')).toString().includes('#ccaaff'))
      await fit('svg')
      await click('裁切与导出')
      const vectorRaster = await file('导出图片')
      assert.equal(vectorRaster.readUInt32BE(16), 200)
      assert.equal(vectorRaster.readUInt32BE(20), 130)
      await click('关闭')
      await page.getByRole('searchbox').fill('gif')
      await click('查看作品')
      await click('动画逐帧')
      await fit('gif')
      const frames = await file('导出全部帧')
      assert.equal(Object.keys(unzipSync(frames)).length, 1)
      await click('关闭')
      await page.getByRole('searchbox').fill('')
      await click('存储与备份')
      await click('导出全部作品')
      const archive = await file('导出备份')
      await click('存储与备份')
      await click('锁定作品库')
      await click('解锁作品库')
      await page.getByPlaceholder('至少 8 位，请使用独立口令').fill('demo-portable-pass')
      await click('解锁')
      await page.waitForFunction(() => window.fixture.items.length === 4)
      await click('多选')
      await click('全选本页')
      await click('删除所选')
      await click('确认删除')
      await page.waitForFunction(() => window.fixture.items.length === 0)
      await click('存储与备份')
      await click('恢复备份')
      await page
        .getByLabel('作品备份文件')
        .setInputFiles({ name: 'demo.gpt-image', mimeType: 'application/octet-stream', buffer: archive })
      await click('确认恢复')
      await page.waitForFunction(() => window.fixture.items.length === 4)
      await page.getByText('山海', { exact: true }).waitFor()
      await click('存储与备份')
      await click('关闭作品库加密')
      await click('确认关闭')
      await page.waitForFunction(() => !document.querySelector('dialog'))
      assert.equal(await page.evaluate(async () => await window.tools.galleryEncrypted()), false)
      await page.evaluate(async () => {
        const t = window.tools
        const source = await t.fullArtwork(window.fixture.items.find((a) => a.id === 'child'))
        const c = await t.rasterExport(source.blob, {
          x: 0,
          y: 0,
          w: 800,
          h: 640,
          width: 100,
          height: 80,
          format: 'webp',
        })
        const stats = await t.alphaStats(c)
        if (stats.total !== 8000 || stats.empty < 3900) throw Error('Alpha transparency lost')
        const jpg = await t.rasterExport(source.blob, {
          x: 0,
          y: 0,
          w: 800,
          h: 640,
          width: 100,
          height: 80,
          format: 'jpeg',
        })
        const jpgStats = await t.alphaStats(jpg)
        if (jpgStats.total !== 8000 || jpgStats.empty + jpgStats.partial)
          throw Error('JPEG background not opaque')
        const duplicates = Array.from({ length: 21 }, (_, i) => ({ ...source, id: 'duplicate-' + i }))
        await t.saveGallery(duplicates)
        window.fixture.setItems(await t.readGallery())
      })
      await page.waitForFunction(() => document.querySelectorAll('.tile').length === 24)
      await click('下一页')
      await page.waitForFunction(() => document.querySelectorAll('.tile').length === 1)
      await click('上一页')
      assert.equal(await page.locator('.tile').count(), 24)
      assert.equal(
        await page.evaluate(async () => {
          await window.tools.clearGallery()
          return (await window.tools.readGallery()).length
        }),
        0,
      )
      assert.deepEqual(errors, [])
      console.log(
        width,
        'organize, ZIP, refs, comparison, history, crop, SVG, GIF, restore, decrypt, page navigation, responsive layout OK',
      )
    } catch (e) {
      console.error(width, errors, await page.locator('body').innerText())
      throw e
    } finally {
      await c.close()
    }
  }
} finally {
  await browser?.close()
  await server.close()
}
