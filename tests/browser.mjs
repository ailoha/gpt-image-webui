import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const port = 5198
const origin = 'http://127.0.0.1:' + port
const vite = await createServer({
  root,
  cacheDir: root + 'node_modules/.flow-cache',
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
  const results = await Promise.allSettled([exercise(1440, 900), exercise(375, 812)])
  for (const r of results)
    if (r.status === 'rejected') {
      console.error(r.reason)
      process.exitCode = 1
    }
} finally {
  await browser?.close()
  await vite.close()
}

async function exercise(width, height) {
  const mobile = width < 600
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: mobile,
    isMobile: mobile,
    serviceWorkers: 'block',
    acceptDownloads: true,
  })
  const page = await context.newPage()
  const log = (...a) => console.log(width, ...a)
  const secret = 'mock-local-token-not-a-real-key'
  const pass = 'fake-local-password'
  const models = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst']
  const usage = {
    input_tokens_details: { text_tokens: 5, image_tokens: 0 },
    output_tokens: 100,
    input_tokens: 5,
    total_tokens: 105,
  }
  const calls = [],
    errors = [],
    overflow = []
  let png,
    mode = ''
  const formats = {
    gif: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
    svg: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect x="0" y="0" width="60" height="60" fill="red"/><a href="https://example.invalid/">Example</a></svg>',
    ).toString('base64'),
  }
  context.setDefaultTimeout(10000)
  page.on('pageerror', (e) => errors.push(e.message))
  await context.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (url.origin === origin && !req.headers().authorization) return route.continue()
    if (url.origin !== 'https://api.openai.com') {
      errors.push('blocked unexpected request ' + url.origin)
      return route.abort()
    }
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'POST, GET, OPTIONS',
      'access-control-allow-headers': 'content-type,authorization',
    }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (
      req.headers().authorization !== 'Bearer ' + secret ||
      req.headers().referer ||
      req.headers().cookie
    ) {
      errors.push('unexpected authorization, referer, or cookies')
      return route.abort()
    }
    const path = url.pathname
    const body = req.postDataBuffer()
    const payload =
      body && req.headers()['content-type'].startsWith('application/json')
        ? req.postDataJSON()
        : body?.toString('latin1')
    calls.push({ path, payload })
    if (path === '/v1/models')
      return route.fulfill({ headers, json: { data: models.map((id) => ({ id })) } })
    if (!['/v1/images/generations', '/v1/images/edits'].includes(path)) {
      errors.push(path)
      return route.abort()
    }
    if (mode === 'quota')
      return route.fulfill({
        status: 429,
        headers,
        json: { error: { code: 'credit_balance_exhausted', message: secret } },
      })
    if (mode === 'abort') {
      await new Promise((r) => setTimeout(r, 1300))
      return route.abort().catch(() => {})
    }
    if (payload?.stream) {
      const body = ['partial_image', 'completed']
        .map(
          (name) => 'data: ' + JSON.stringify({ type: 'image_generation.' + name, b64_json: png }) + '\n\n',
        )
        .join('')
      return route.fulfill({ headers, contentType: 'text/event-stream', body })
    }
    return route.fulfill({
      headers,
      json: {
        data: Array.from({ length: payload?.n ?? 1 }, () => ({
          b64_json: formats[payload?.output_format] ?? png,
        })),
        usage,
      },
    })
  })
  const btn = (name, src = page) => src.getByRole('button', { name, exact: typeof name === 'string' })
  const click = async (name, src = page) => {
    const b = btn(name, src)
    if (mobile) await b.tap()
    else await b.click()
  }
  const select = (name, v) => page.getByRole('combobox', { name, exact: true }).selectOption(v)
  const prompt = page.locator('#prompt')
  const vault = () => page.evaluate(() => localStorage.getItem('gpt-image-webui:key:v1'))
  const toast = (text) => page.getByText(text, { exact: false }).first().waitFor()
  const fit = async (label) => {
    const details = await page.evaluate(() => {
      const d = document.querySelector('dialog[open]') ?? document.documentElement
      return [d.scrollWidth, d.clientWidth]
    })
    if (details[0] > details[1] + 1) overflow.push([label, ...details])
  }
  const unlock = async (wrong = false) => {
    await click('解锁 API Key')
    if (wrong) {
      await page.getByPlaceholder('解锁已保存的 API Key').fill(pass + '-incorrect')
      await click('解锁密钥')
      await toast('解锁失败')
    }
    await page.getByPlaceholder('解锁已保存的 API Key').fill(pass)
    await click('解锁密钥')
    await btn('管理 API Key').waitFor()
  }
  const clear = async () => {
    await click('管理 API Key')
    await click('清除密钥')
    await click('确认清除本机密钥')
    await btn('配置 API Key').waitFor()
    assert.equal(await vault(), null)
  }
  try {
    await page.goto(origin)
    assert.match(await page.title(), /^gpt-image-webui /)
    assert.equal(await page.locator('.brand strong').innerText(), 'gpt-image-webui')
    await prompt.waitFor()
    if (!mobile) {
      for (const viewportWidth of [320, 358, 375, 436, 621, 640, 741, 961, width]) {
        await page.setViewportSize({ width: viewportWidth, height })
        const fits = await page
          .locator('.head')
          .evaluate((header) =>
            [header, ...header.children].every((el) => el.scrollWidth <= el.clientWidth + 1),
          )
        assert(fits, 'Header overflows at ' + viewportWidth + 'px')
      }
    }
    png = await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = 640
      c.height = 420
      const ctx = c.getContext('2d')
      ctx.fillStyle = 'navy'
      ctx.fillRect(0, 0, c.width, c.height)
      return c.toDataURL().split(',')[1]
    })
    for (const format of ['jpeg', 'webp'])
      formats[format] = await page.evaluate(
        (fmt) =>
          document
            .createElement('canvas')
            .toDataURL('image/' + fmt)
            .split(',')[1],
        format,
      )
    await fit('home')
    await click('下一张')
    await click('使用提示词')
    assert((await prompt.inputValue()).length > 10)
    await click('深色模式')
    await select('模型', models[1])
    await select('画质', 'medium')
    await click('16:9')
    await click(/生成图像/)
    await page.getByPlaceholder('sk-…').fill(secret)
    await click('检测连接')
    await toast('模型列表可见')
    assert.equal(calls.length, 1)
    await page.getByText('在此浏览器加密保存 Key').click()
    await page.getByPlaceholder(/^至少 8/).fill(pass)
    await fit('keyform')
    await click('保存并使用')
    await btn('管理 API Key').waitFor()
    const stored = await vault()
    assert(JSON.parse(stored).cipher)
    const local = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))
    assert(!local.includes(secret) && !local.includes(pass))
    await page.reload()
    await unlock(true)
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    assert.equal(await page.getByRole('combobox', { name: '模型' }).inputValue(), models[1])
    assert.equal(await page.getByRole('combobox', { name: '画质' }).inputValue(), 'medium')
    assert.equal(await btn('16:9').getAttribute('aria-pressed'), 'true')
    await click('管理 API Key')
    await click('立即锁定')
    await unlock()
    await clear()
    await page.reload()
    await btn('配置 API Key').waitFor()
    await click('配置 API Key')
    await page.getByPlaceholder('sk-…').fill(secret)
    await click('仅本次使用')
    assert.equal(await vault(), null)
    log('Key settings, encrypted reload, wrong password, lock, clear, theme, preferences OK')
    await click('浅色模式')
    await prompt.fill('mock cloud example')
    await select('生成数量', '2')
    await click(/生成图像/)
    await page.locator('.resultbar').waitFor()
    assert.equal(calls.at(-1).path, '/v1/images/generations')
    assert.equal(calls.at(-1).payload.n, 2)
    assert.equal(calls.at(-1).payload.model, models[1])
    assert.equal(calls.at(-1).payload.size, '1536x864')
    assert.equal(calls.at(-1).payload.quality, 'medium')
    assert.equal(await page.locator('.generated button').count(), 2)
    await fit('results')
    await click('收藏')
    await btn('取消收藏').waitFor()
    const download = page.waitForEvent('download')
    await click('下载')
    assert.match((await download).suggestedFilename(), /^gpt-image-webui-[0-9a-f]{8}\.png$/)
    await click('继续编辑')
    await prompt.fill('mock edit')
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'source.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    await click('标注首图')
    const board = page.locator('dialog canvas')
    await board.waitFor()
    if (mobile) await board.tap()
    else await board.click()
    await click('应用标注')
    await btn('修改标注').waitFor()
    await fit('refs')
    await click(/编辑图像/)
    await page.waitForFunction(() => document.querySelectorAll('.generated button').length === 3)
    assert.equal(calls.at(-1).path, '/v1/images/edits')
    const multipart = calls.at(-1).payload
    assert.equal(multipart.match(/name="image\[\]"/g).length, 2)
    assert(multipart.includes('name="markup"'))
    await click('移除参考图 1')
    await btn('标注首图').waitFor()
    await click('移除参考图 1')
    log('sample, 2 generations, download, 2-file edit with markup OK')
    await click('作品库')
    await fit('gallery')
    await click('已收藏')
    assert.equal(await page.locator('.tile').count(), 1)
    await page.getByRole('searchbox').fill('nonmatch')
    await click('清除筛选')
    assert.equal(await page.locator('.tile').count(), 3)
    await page.reload()
    await btn('配置 API Key').waitFor()
    await click('作品库')
    await page.waitForFunction(() => document.querySelectorAll('.tile').length === 3)
    await click('已收藏')
    await click('查看作品')
    const detail = page.locator('dialog.wide')
    await detail.waitFor()
    await fit('details')
    await click('删除作品', detail)
    await click('确认删除')
    await toast('没有匹配的作品')
    await click('清除筛选')
    assert.equal(await page.locator('.tile').count(), 2)
    await click('删除', page.locator('.tile').first())
    await click('确认删除')
    await page.waitForFunction(() => document.querySelectorAll('.tile').length === 1)
    await page.reload()
    await click('作品库')
    await page.waitForFunction(() => document.querySelectorAll('.tile').length === 1)
    await page.getByText('在本机保存新作品及提示词').click()
    await click('创作台')
    log('IndexedDB reload, search, favorites and deletion OK')
    await click('配置 API Key')
    await page.getByPlaceholder('sk-…').fill(secret)
    await click('仅本次使用')
    await click(/高级设置/)
    await prompt.fill('mock advanced')
    const submitFormat = async (format, count) => {
      await click(/生成图像/)
      await page.waitForFunction((n) => document.querySelectorAll('.generated button').length === n, count)
      await page.waitForFunction(() => document.querySelector('.output img')?.naturalWidth > 0)
      assert.equal(calls.at(-1).payload.output_format, format)
      assert.equal(calls.at(-1).payload.n, 1)
      assert.equal(calls.at(-1).payload.stream, undefined)
    }
    await select('格式', 'gif')
    await fit('GIF')
    await submitFormat('gif', 2)
    assert.equal(calls.at(-1).payload.frame_count, 9)
    assert.equal(calls.at(-1).payload.frame_duration_ms, 200)
    await select('格式', 'svg')
    assert(await page.getByRole('combobox', { name: '生成数量' }).isDisabled())
    await submitFormat('svg', 3)
    const xml = await page.locator('.output img').evaluate(async (e) => await (await fetch(e.src)).text())
    assert(xml.includes('<rect') && !xml.includes('href='))
    await select('格式', 'webp')
    await select('背景', 'transparent')
    await submitFormat('webp', 4)
    assert.equal(calls.at(-1).payload.output_compression, 95)
    assert.equal(calls.at(-1).payload.background, 'transparent')
    await select('格式', 'jpeg')
    await submitFormat('jpeg', 5)
    assert.equal(calls.at(-1).payload.background, 'auto')
    log('GIF/SVG/WebP/JPEG formats, transparency and compression OK')
    await select('格式', 'png')
    await select('流式预览', '1')
    await prompt.fill('mock SSE')
    await click(/生成图像/)
    await page.waitForFunction(() => document.querySelectorAll('.generated button').length === 6)
    assert.equal(calls.at(-1).payload.stream, true)
    await toast('仅本页')
    mode = 'quota'
    await click(/生成图像/)
    await toast('额度不足')
    assert(!(await page.locator('body').innerText()).includes(secret))
    mode = 'abort'
    const waiting = page.waitForRequest('https://api.openai.com/v1/images/generations')
    await click(/生成图像/)
    await waiting
    await click('停止等待')
    await toast('已停止等待')
    await page.reload()
    await click('作品库')
    await page.waitForFunction(() => document.querySelectorAll('.tile').length === 1)
    assert.deepEqual(errors, [])
    assert.equal(calls.length, 10)
    assert.deepEqual(overflow, [])
    log('SSE, quota, abort, non-persistence and responsive layout OK')
  } catch (e) {
    console.error(
      width,
      'errors',
      errors,
      'calls',
      calls.map((x) => x.path),
      'overflow',
      overflow,
    )
    console.error(
      width,
      await page
        .locator('body')
        .innerText()
        .catch(() => 'document failed'),
    )
    throw e
  } finally {
    await context.close()
  }
}
