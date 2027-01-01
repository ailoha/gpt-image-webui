import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

// Test the static build with the actual deployment policy. Never start the API adapter.
const root = fileURLToPath(new URL('../demo/', import.meta.url))
const config = JSON.parse(await readFile(root + 'vercel.json', 'utf8'))
const headers = Object.fromEntries(config.headers[0].headers.map(({ key, value }) => [key, value]))
const live = process.argv.includes('--live')
const origin = live ? 'https://gpt-image-demo.ailoha.com' : 'http://127.0.0.1:5356'
const site = live
  ? undefined
  : await preview({
      root,
      configFile: false,
      envFile: false,
      preview: { host: '127.0.0.1', port: 5356, strictPort: true, headers },
      logLevel: 'error',
    })
let browser
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: live ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  for (const width of [1440, 375, 320]) await exercise(width)
} finally {
  await browser?.close()
  await site?.close()
}

async function exercise(width) {
  const desktop = width > 960
  const context = await browser.newContext({
    viewport: { width, height: desktop ? 935 : 812 },
    isMobile: !desktop,
    hasTouch: !desktop,
    colorScheme: 'light',
    locale: 'zh-CN',
    serviceWorkers: 'block',
    acceptDownloads: true,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(live ? 25000 : 8500)
  const unexpected = []
  const requests = new Set()
  await context.route('**/*', (route) => {
    const req = route.request()
    const u = new URL(req.url())
    if (
      req.method() !== 'GET' ||
      u.origin !== origin ||
      u.search ||
      !/^\/(?:assets\/[\w.-]+\.(?:js|css)|examples\/[\w-]+\.webp|logo\.svg)?$/.test(u.pathname)
    ) {
      unexpected.push([req.method(), u.pathname])
      return route.abort()
    }
    requests.add(u.pathname)
    return route.continue()
  })
  page.on('pageerror', (e) => unexpected.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') unexpected.push(msg.text().slice(0, 200))
  })
  const shot = async (name) => {
    if (process.env.WEBUI_SHOTS)
      await page.screenshot({
        path: process.env.WEBUI_SHOTS + '/demo-' + name + width + '.png',
        fullPage: true,
      })
  }
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const fit = async (name) => {
    const over = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          'html,.demo-bar .container,.head,.composer,.viewer,.generate,dialog[open]',
        ),
      )
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 2)
        .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
    )
    assert.deepEqual(over, [], name + ' layout at ' + width)
  }
  const lang = page.locator('.language-choice select')
  const change = async (id) => {
    await lang.selectOption(id)
    await page.waitForFunction((x) => document.documentElement.lang === x, id)
    await fit(id)
  }
  try {
    const response = await page.goto(origin)
    assert.equal(response.status(), 200)
    assert.match(response.headers()['content-security-policy'] || '', /connect-src 'none'/)
    await page.locator('.demo-bar').waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')
    assert.match(await page.title(), /demo/i)
    assert.equal(await page.locator('input[type=password],.access-panel,.oldOrigin').count(), 0)
    assert.match(await page.locator('.generate').innerText(), /Preview sample/)
    assert.equal(await page.locator('.strip button').count(), 6)
    await page.waitForFunction(() => document.querySelector('.sample img')?.naturalWidth)
    await fit('initial')
    await shot('home')
    await page.locator('.keyButton').click()
    assert.equal(await lang.inputValue(), 'en')
    assert.doesNotMatch(
      await page.locator('dialog').innerText(),
      /password|API key|sign out|connect|server/i,
    )
    for (const id of ['es', 'ja', 'zh-TW', 'zh-CN']) await change(id)
    await click('关闭')
    assert.match(await page.locator('.demo-bar a').getAttribute('href'), /README.zh-CN.md/)
    await click('深色模式')
    await click('高级模式')
    assert.equal(await page.locator('.wk-bar').count(), 0)
    await click('提示词工具')
    assert.equal(await page.getByText('AI 助手').count(), 0)
    await page.getByText('结构化', { exact: true }).waitFor()
    await click('关闭')
    await click('下一张')
    await click('使用提示词')
    assert((await page.locator('#prompt').inputValue()).length > 10)
    const marker = 'private-demo-input-42'
    await page.locator('#prompt').fill(marker)
    if (desktop) {
      await page.locator('.promptFoot input[type=file]').setInputFiles(root + '../public/examples/cat.webp')
      await page.locator('.refThumb img').waitFor()
      await click('管理参考图 1')
      assert.equal(await page.getByLabel('远程参考图').count(), 0)
      await click('关闭')
    }
    await click('16:9')
    if (desktop) await click('4K 横版')
    else await page.getByLabel('分辨率', { exact: true }).selectOption('1536x864')
    await page.locator('.advanced .expand').click()
    const formats = page.getByLabel('格式', { exact: true })
    assert.deepEqual(await formats.locator('option').evaluateAll((rows) => rows.map((o) => o.value)), [
      'png',
      'jpeg',
      'webp',
    ])
    if (!desktop) await formats.selectOption(width === 320 ? 'jpeg' : 'webp')
    await page.locator('.advanced .expand').click()
    await fit('advanced')
    await shot('advanced')
    if (desktop) await page.locator('#prompt').press('Control+Enter')
    else await page.locator('.generate').click()
    const output = page.locator('.stage.output img')
    await output.waitFor()
    await page.waitForFunction(() => document.querySelector('.stage.output img')?.naturalWidth)
    const expected = desktop ? [3840, 2160] : [1536, 864]
    assert.deepEqual(await output.evaluate((img) => [img.naturalWidth, img.naturalHeight]), expected)
    assert.match(await output.getAttribute('alt'), /驶向夏天/)
    await fit('result')
    await shot('result')
    if (!desktop) {
      await click('保存到相册')
      await page.waitForFunction(() => document.querySelector('.photo-original')?.naturalWidth)
      assert.equal(await page.locator('.photo-original').evaluate((img) => img.naturalWidth), expected[0])
      await click('关闭')
    }
    const download = page.waitForEvent('download')
    await click('下载')
    const data = await readFile(await (await download).path())
    if (desktop) {
      assert.equal(data.toString('ascii', 1, 4), 'PNG')
      assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], expected)
    } else if (width === 375) assert.equal(data.toString('ascii', 8, 12), 'WEBP')
    else assert.equal(data.readUInt16BE(0), 0xffd8)
    assert(!data.includes(marker))
    await page.waitForFunction(() => !document.querySelector('.generate').disabled)
    await page.reload()
    await page.locator('.demo-bar').waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN')
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    await click('作品库')
    await page.getByRole('button', { name: '查看作品', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '查看作品', exact: true }).count(), 1)
    assert(!(await page.locator('body').innerText()).includes(marker))
    await click('查看作品')
    await page.locator('dialog img').first().waitFor()
    await fit('detail')
    assert.deepEqual(unexpected, [])
    console.log(
      'Static demo OK',
      width,
      expected.join('x'),
      data.length,
      'bytes,',
      requests.size,
      'static resources, no API traffic',
    )
  } catch (error) {
    console.error(
      'Demo check failed',
      width,
      unexpected,
      (await page.locator('body').innerText()).slice(0, 480),
    )
    await shot('failure')
    throw error
  } finally {
    await context.close()
  }
}
