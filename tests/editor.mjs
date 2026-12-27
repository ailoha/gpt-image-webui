import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const port = 5201
const origin = 'http://127.0.0.1:' + port
// Mount the real composer in a controlled state. No API requests or credentials.
const fixture = `
import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import {Composer,buildPrompt} from './Composer'
import {preserveOutside} from './imageFiles'
import {defaults} from './studio'
import './styles.css'
function App(){
  const [draft,set]=useState({settings:defaults,prompt:'杯子',images:[]})
  window.fixture={draft,buildPrompt,preserveOutside}
  return <div style={{maxWidth:400}}><Composer draft={draft} change={p=>set(prev=>({...prev,...p}))} pro active notify={console.info}/></div>
}
createRoot(document.getElementById('root')).render(<App/>)
`
const vite = await createServer({
  root,
  cacheDir: root + 'node_modules/.editor-cache',
  plugins: [
    {
      name: 'test-composer',
      enforce: 'pre',
      load(id) {
        if (id === root + 'src/main.tsx?editor') return fixture
      },
    },
  ],
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
  logLevel: 'error',
})
let browser
try {
  await vite.listen()
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  for (const width of [390, 1440, 320]) {
    const mobile = width < 600
    const context = await browser.newContext({
      viewport: { width, height: 850 },
      isMobile: mobile,
      hasTouch: mobile,
      acceptDownloads: true,
      serviceWorkers: 'block',
    })
    const errors = []
    await context.route('**/*', async (route) => {
      if (route.request().url() === origin + '/') {
        const response = await route.fetch()
        return route.fulfill({
          response,
          body: (await response.text()).replace('/src/main.tsx', '/src/main.tsx?editor'),
        })
      }
      if (new URL(route.request().url()).origin === origin) return route.continue()
      errors.push('unexpected remote fetch')
      return route.abort()
    })
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(4000)
    page.on('dialog', (d) => d.accept())
    const b = (name) => page.getByRole('button', { name, exact: true })
    const click = async (name) => {
      if (mobile) await b(name).tap()
      else await b(name).click()
    }
    const select = (name, v) => page.getByRole('combobox', { name, exact: true }).selectOption(v)
    const fit = async (label) => {
      const [outer, inner] = await page.evaluate(() => {
        const node = document.querySelector('dialog[open]') ?? document.documentElement
        return [node.scrollWidth, node.clientWidth]
      })
      assert(outer <= inner + 1, label + ' overflow on ' + width + ': ' + [outer, inner])
    }
    try {
      await page.goto(origin)
      await page.locator('#prompt').waitFor()
      await click('更多')
      await fit('presets')
      await click('21:9')
      await click('最高')
      assert.equal(await page.evaluate(() => window.fixture.draft.settings.size), '3808x1632')
      await select('分辨率', 'custom')
      await page.getByLabel('自定义宽度').fill('3837')
      await click('修正尺寸')
      assert.equal(await page.getByRole('alert').count(), 0)
      await click('收藏尺寸')
      await page.getByLabel('锁定比例').check()
      await page.getByLabel('自定义高度').fill('1280')
      assert.equal(+(await page.getByLabel('自定义宽度').inputValue()) % 16, 0)
      await fit('custom')
      await click('重置')
      await click('模型与费用说明')
      await page.locator('.qualityCosts table').waitFor()
      assert.equal(await page.locator('.qualityCosts tbody tr').count(), 5)
      await fit('cost')
      await click('关闭')
      const source = await page.evaluate(() => {
        const c = document.createElement('canvas')
        c.width = c.height = 1024
        const t = c.getContext('2d')
        t.fillStyle = 'blue'
        t.fillRect(0, 0, 1024, 1024)
        return c.toDataURL()
      })
      const file = {
        name: 'source.png',
        mimeType: 'image/png',
        buffer: Buffer.from(source.split(',')[1], 'base64'),
      }
      await page.locator('.promptBox input[type=file]').setInputFiles([file, { ...file, name: 'ref.png' }])
      await click('匹配尺寸')
      await click('管理参考图')
      await fit('reference manager')
      await page.getByLabel('图 1 用途').fill('仅参考颜色')
      await page.getByTitle('设为首图').last().click()
      assert.equal(await page.getByLabel('图 2 用途').inputValue(), '仅参考颜色')
      await page.getByLabel('远程参考图').fill('https://example.org/one.png')
      await click('添加')
      await page.getByLabel('远程参考图').fill('file-abc')
      await click('添加')
      await page.getByLabel('远程参考图').fill(source.split(',')[1])
      await click('添加')
      assert.deepEqual(
        await page.evaluate(() => {
          const { draft, buildPrompt } = window.fixture
          return [draft.images.map((f) => f.name), draft.references.length, buildPrompt(draft)]
        }),
        [['ref.png', 'source.png'], 5, '图 2 · 仅参考颜色\n\n杯子'],
      )
      await page.locator('summary').filter({ hasText: '移除照片' }).click()
      await click('移除元数据')
      await page.waitForFunction(() => window.fixture.draft.images[0].name === 'clean.png')
      await page.getByTitle('设为首图').last().click()
      await click('完成')
      await page.locator('input[aria-label="上传远程首图的 PNG 图层"]').setInputFiles(file)
      await click('移除图层')
      await click('管理参考图')
      await page.getByTitle('设为首图').nth(1).click()
      await click('完成')
      await fit('source images')
      await click('局部重绘')
      const canvas = page.locator('.markup canvas')
      await canvas.waitFor()
      await fit('mask')
      await click('全选')
      await click('反选')
      await click('撤销')
      await click('重做')
      await click('清空')
      if (mobile) await canvas.tap()
      else await canvas.click()
      await page.getByLabel('羽化').fill('3')
      const download = page.waitForEvent('download')
      await click('导出')
      const blob = await readFile(await (await download).path())
      assert.equal(blob.readUInt32BE(16), 1024)
      await page.locator('input[aria-label="导入遮罩 PNG"]').setInputFiles({ ...file, buffer: blob })
      await click('应用遮罩')
      await page.getByLabel('严格保留未选区域').check()
      const pixels = await page.evaluate(async () => {
        const { draft, preserveOutside } = window.fixture
        const c = document.createElement('canvas')
        c.width = c.height = 1024
        const ctx = c.getContext('2d')
        ctx.fillStyle = 'red'
        ctx.fillRect(0, 0, 1024, 1024)
        const out = await new Promise((done) => c.toBlob(done))
        const result = await preserveOutside(draft.images[0], draft.mask, out)
        ctx.drawImage(await createImageBitmap(result), 0, 0)
        return [
          draft.strictMask,
          ...ctx.getImageData(512, 512, 1, 1).data,
          ...ctx.getImageData(0, 0, 1, 1).data,
        ]
      })
      assert.deepEqual(pixels, [true, 255, 0, 0, 255, 0, 0, 255, 255])
      await click('移除图层')
      await click('标注首图')
      await click('矩形')
      const bounds = await canvas.boundingBox()
      await page.mouse.move(bounds.x + 10, bounds.y + 10)
      await page.mouse.down()
      await page.mouse.move(bounds.x + 100, bounds.y + 100, { steps: 8 })
      await page.mouse.up()
      await click('文字')
      await page.getByPlaceholder('输入内容后点选位置').fill('杯子')
      await canvas.click()
      await click('放大画布')
      await click('平移')
      await click('适应')
      await click('应用标注')
      await page.waitForFunction(() => Boolean(window.fixture.draft.markup))
      await click('移除图层')
      await page.locator('.expand').click()
      await select('内容审核', 'low')
      await select('传输方式', 'sse')
      assert(
        await page.evaluate(() => {
          const s = window.fixture.draft.settings
          return s.moderation === 'low' && s.stream && !s.partial_images
        }),
      )
      await page.getByLabel('允许 OpenAI 保存本次编辑').check()
      await page.getByText('匿名安全标识（可选）').click()
      await click('生成匿名编号')
      await select('格式', 'svg')
      await page.getByPlaceholder('仅已开通模型选择的项目填写 ID').fill('sample')
      await select('SVG 编写推理强度', 'medium')
      await fit('svg')
      await select('格式', 'gif')
      await click('快速')
      await page.getByText(/20 FPS/).waitFor()
      await fit('gif')
      assert.deepEqual(errors, [])
      console.log(width, 'mask, preserve, markup, import, dimensions, references, advanced controls OK')
    } catch (error) {
      console.error(await page.locator('body').innerText(), errors)
      throw error
    } finally {
      await context.close()
    }
  }
  await integration(browser)
} finally {
  await browser?.close()
  await vite.close()
}

// Also exercise the production UI, actual request serializer, queue and
// response handling. Every OpenAI call is intercepted locally.
async function integration(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 840 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  context.setDefaultTimeout(6000)
  const calls = [],
    errors = []
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  let red
  await context.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url())
    if (url.origin === origin && !request.headers().authorization) return route.continue()
    if (url.origin !== 'https://api.openai.com' || url.pathname !== '/v1/images/edits') {
      errors.push('unexpected request ' + url.origin)
      return route.abort()
    }
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'POST,OPTIONS',
      'access-control-allow-headers': 'authorization,x-client-request-id,content-type',
      'access-control-expose-headers': 'x-request-id',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    assert.equal(request.headers().authorization, 'Bearer fixture-editor')
    const json = request.headers()['content-type'].startsWith('application/json')
    calls.push(json ? request.postDataJSON() : request.postDataBuffer().toString('latin1'))
    return route.fulfill({
      headers: { ...headers, 'x-request-id': 'req_img' + calls.length },
      json: { data: [{ b64_json: red, encrypted_edit_state: 'opaque_edit_token' }] },
    })
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).tap()
  async function send(count) {
    await page.locator('#prompt').fill('本地测试 ' + count)
    await page.locator('.composer .primary.generate').tap()
    if (count > 1)
      await page.waitForFunction((n) => document.querySelectorAll('.generated button').length === n, count)
    await page.waitForFunction(() => document.querySelector('.output img')?.naturalWidth === 1024)
  }
  try {
    await page.goto(origin)
    await click('高级模式')
    await click('配置 API Key')
    await page.getByPlaceholder('sk-…').fill('fixture-editor')
    await click('仅本次使用')
    const [r, b] = await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = c.height = 1024
      const ctx = c.getContext('2d')
      return ['red', 'blue'].map((color) => {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1024, 1024)
        return c.toDataURL().split(',')[1]
      })
    })
    red = r
    await page
      .locator('.promptBox input[type=file]')
      .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(b, 'base64') })
    await click('局部重绘')
    await page.locator('.markup canvas').tap()
    await click('应用遮罩')
    await page.getByLabel('严格保留未选区域').check()
    await send(1)
    assert(calls[0].includes('name="mask"') && !calls[0].includes('name="markup"'))
    const pixels = await page.locator('.output img').evaluate((img) => {
      const c = document.createElement('canvas')
      c.width = c.height = 1024
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      return [...ctx.getImageData(512, 512, 1, 1).data, ...ctx.getImageData(0, 0, 1, 1).data]
    })
    assert.deepEqual(pixels, [255, 0, 0, 255, 0, 0, 255, 255])
    await click('移除图层')
    await click('管理参考图')
    await page.getByLabel('远程参考图').fill('file-ref1')
    await click('添加')
    await click('完成')
    await page.locator('.expand').tap()
    await page.getByLabel('允许 OpenAI 保存本次编辑').check()
    await send(2)
    assert.equal(calls[1].images[1].file_id, 'file-ref1')
    assert.equal(calls[1].store, true)
    await click('继续编辑')
    await click('云端请求续编')
    await send(3)
    assert.equal(calls[2].previous_request_id, 'req_img2')
    assert.equal(calls[2].images, undefined)
    await click('继续编辑')
    await click('本地状态续编')
    await send(4)
    assert(calls[3].includes('name="encrypted_edit_state"') && calls[3].includes('opaque_edit_token'))
    assert.deepEqual(errors, [])
    console.log('Integrated mask, strict output, mixed file ID, stored edit and stateful continuation OK')
  } catch (e) {
    console.error(await page.locator('body').innerText(), errors)
    throw e
  } finally {
    await context.close()
  }
}
