import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const origin = 'http://127.0.0.1:5296'
const vite = await createServer({
  root,
  cacheDir: root + 'node_modules/.ws-cache',
  server: { host: '127.0.0.1', port: 5296, hmr: false, strictPort: true },
  logLevel: 'error',
})
let browser
try {
  await vite.listen()
  browser = await chromium.launch({
    headless: true,
    channel: 'chrome',
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  await Promise.all([1440, 375].map(run))
} finally {
  await browser?.close()
  await vite.close()
}
async function run(width) {
  const context = await browser.newContext({
    viewport: { width, height: width === 1440 ? 900 : 812 },
    isMobile: width < 500,
    hasTouch: width < 500,
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(6500)
  const errors = [],
    calls = [],
    confirms = []
  let parallel = 0,
    max = 0,
    accept = true
  const secrets = ['mock-account-first', 'mock-account-second']
  let failNext = false
  const wire = async (r) => {
    const req = r.request(),
      url = new URL(req.url())
    if (url.origin === origin && !req.headers().authorization) return r.continue()
    if (url.origin !== 'https://api.openai.com' || url.pathname !== '/v1/images/generations') {
      errors.push('Unexpected origin/path ' + url.origin + url.pathname)
      return r.abort()
    }
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-headers':
        'content-type,authorization,x-client-request-id,openai-organization,openai-project',
      'access-control-allow-methods': 'POST,OPTIONS',
      'access-control-expose-headers': 'x-request-id',
    }
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers })
    const i = secrets.findIndex((k) => 'Bearer ' + k === req.headers().authorization)
    if (i < 0) errors.push('invalid auth')
    const b = req.postDataJSON()
    calls.push({ prompt: b.prompt, model: b.model, i })
    headers['x-request-id'] = 'req_mock_' + calls.length
    if (failNext) {
      failNext = false
      return r.fulfill({ status: 429, headers, json: { error: { code: 'rate_limit_exceeded' } } })
    }
    parallel++
    max = Math.max(max, parallel)
    await new Promise((done) => setTimeout(done, 290))
    parallel--
    return r.fulfill({
      headers,
      json: {
        model: b.model,
        quality: b.quality,
        size: b.size,
        data: [
          {
            b64_json:
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
          },
        ],
        usage: {
          input_tokens: 2,
          input_tokens_details: { text_tokens: 2, image_tokens: 0 },
          output_tokens: 9,
          total_tokens: 11,
        },
      },
    })
  }
  await context.route('**/*', wire)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => {
    confirms.push(d.message())
    return accept ? d.accept() : d.dismiss()
  })
  const b = (name, p = page) => p.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name, p) => b(name, p).click()
  const dialog = page.locator('dialog[open]').last()
  const close = () => click('关闭', dialog)
  const fill = (name, s) => page.getByLabel(name, { exact: true }).fill(s)
  const shot = async (name) => {
    if (process.env.WEBUI_SHOTS)
      await page.screenshot({ path: process.env.WEBUI_SHOTS + '/' + name + width + '.png' })
  }
  const fit = async (name) => {
    const info = await page.evaluate(() =>
      [...document.querySelectorAll('html,dialog[open]')].map((e) => [e.clientWidth, e.scrollWidth]),
    )
    assert(
      info.every(([a, b]) => a + 1 >= b),
      name + JSON.stringify(info),
    )
  }
  const openTasks = () => click(/^任务队列/)
  const results = async (n) =>
    page.waitForFunction((n) => document.querySelectorAll('.generated button').length === n, n)
  try {
    await page.goto(origin)
    await b('普通模式').waitFor()
    assert.equal(await b('普通模式').getAttribute('aria-pressed'), 'true')
    await page.waitForFunction(() => document.querySelector('.stage img')?.naturalWidth)
    await fit('ordinary')
    await shot('home')
    await click('高级模式')
    await fit('advanced')
    await shot('advanced')
    await click('提示词工具')
    await click('结构化')
    await fill('主体', 'a moon')
    await click('组合成提示词')
    await click('模板', dialog)
    await dialog.getByPlaceholder('模板名称').fill('New template')
    await click('保存为模板')
    await fit('templates')
    await click('使用这段提示词')
    assert((await page.locator('#prompt').inputValue()).includes('a moon'))
    await click('配置 API Key')
    await page.getByPlaceholder('sk-…').fill(secrets[0])
    await page.getByText('在此浏览器加密保存 Key').click()
    await page.getByPlaceholder(/^至少 8/).fill('fake-first-password')
    await click('保存并使用')
    await b('管理 API Key').waitFor()
    await click('用量与预算')
    await b('预算设置').waitFor()
    await fit('usage')
    await shot('budget')
    await click('预算设置')
    await fill('每日上限（美元）', '0.001')
    await click('保存预算')
    await close()
    await click(/生成图像/)
    await page.getByText(/每日本地预算已达/).waitFor()
    assert.equal(calls.length, 0)
    await click('用量与预算')
    await click('预算设置')
    await fill('每日上限（美元）', '1')
    await fill('单次确认金额（美元）', '0.01')
    await click('保存预算')
    await close()
    accept = false
    await click(/生成图像/)
    await page.waitForTimeout(160)
    accept = true
    assert(confirms.some((v) => v.includes('提醒金额')))
    assert.equal(calls.length, 0)
    await openTasks()
    await click('暂停队列')
    await close()
    await click('批量创作')
    await fill('批量提示词', 'one\ntwo\nthree')
    await click('确认并加入队列')
    await b('继续队列').waitFor()
    await fit('queue')
    assert.equal(calls.length, 0)
    await b('上移').last().click()
    await b('移除任务').last().click()
    await dialog.getByText('暂存与恢复').click()
    // Hold the actual IndexedDB read until we have tried both exit paths.
    await page.evaluate(() => {
      const read = IDBObjectStore.prototype.get
      IDBObjectStore.prototype.get = function (key) {
        const req = read.call(this, key)
        if (this.name !== 'gallery-config' || key !== 'waiting') return req
        IDBObjectStore.prototype.get = read
        const delayed = {}
        req.onsuccess = () => {
          window.releaseRead = () => {
            delayed.result = req.result
            delayed.onsuccess()
          }
        }
        return delayed
      }
    })
    await click('暂存等待任务')
    await dialog.getByText(/正在读写本机队列/).waitFor()
    await page.keyboard.press('Escape')
    await close()
    assert.equal(await dialog.locator('[inert]').count(), 1)
    assert.equal(calls.length, 0)
    await page.waitForFunction(() => !!window.releaseRead)
    await page.evaluate(() => window.releaseRead())
    await dialog.getByText(/已暂存 2 项/).waitFor()
    await page.reload()
    await click('解锁 API Key')
    await page.getByPlaceholder('解锁已保存的 API Key').fill('fake-first-password')
    await click('解锁密钥')
    await dialog.waitFor({ state: 'hidden' })
    await openTasks()
    await dialog.getByText('暂存与恢复').click()
    await click('恢复到空队列')
    await dialog.getByText(/已恢复到暂停队列/).waitFor()
    assert.equal(calls.length, 0)
    await click('继续队列')
    await close()
    await results(2)
    assert.deepEqual(
      calls.map((c) => c.prompt),
      ['one', 'three'],
    )
    await openTasks()
    await page.getByLabel('并发数', { exact: true }).selectOption('2')
    await close()
    await page.locator('#prompt').fill('compare')
    await click('批量创作')
    await click('参数对比')
    await click('flare', dialog)
    await click('sunburst', dialog)
    await click('确认并加入队列')
    await b('打包下载').waitFor()
    await close()
    await results(4)
    assert.equal(max, 2)
    assert.equal(new Set(calls.slice(2).map((c) => c.model)).size, 2)
    await openTasks()
    const zip = page.waitForEvent('download')
    await click('打包下载')
    assert.equal((await zip).suggestedFilename(), 'images.zip')
    await page.getByLabel('并发数', { exact: true }).selectOption('1')
    await close()
    await click('批量创作')
    const input = dialog.locator('input[type=file]')
    await input.setInputFiles({
      name: 'p.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('prompt,extra\n"red, green",x\nblue,y'),
    })
    await dialog.getByText(/2 个任务/).waitFor()
    failNext = true
    await click('确认并加入队列')
    await b('继续队列').waitFor()
    assert.equal(calls.length, 5)
    await click('继续队列')
    await results(5)
    await click('重试', dialog)
    await results(6)
    assert.deepEqual(
      calls.slice(4).map((c) => c.prompt),
      ['red, green', 'blue', 'red, green'],
    )
    await close()
    await click('用量与预算')
    await page.getByText(/请求 7 次/).waitFor()
    await click('请求记录')
    assert.equal(await dialog.locator('details').count(), 7)
    const json = page.waitForEvent('download')
    await click('导出 JSON')
    assert.equal((await json).suggestedFilename(), 'usage.json')
    await close()
    // Rechecking an active mode must not reset the selected parameters.
    await page.getByRole('combobox', { name: '生成数量', exact: true }).selectOption('2')
    await click('专业生图')
    assert.equal(await page.getByLabel('生成数量', { exact: true }).inputValue(), '2')
    await page.getByRole('combobox', { name: '生成数量', exact: true }).selectOption('1')
    await openTasks()
    await click('暂停队列')
    await page.getByLabel('并发数', { exact: true }).selectOption('3')
    await close()
    await click('批量创作')
    await fill('批量提示词', 'resumed first\nresumed second')
    await click('确认并加入队列')
    await b('继续队列').waitFor()
    await close()
    await click('用量与预算')
    await click('预算设置')
    await fill('每日上限（美元）', '0.075')
    await click('保存预算')
    await close()
    await openTasks()
    await click('继续队列')
    await dialog.getByText(/每日本地预算已达/).waitFor()
    await results(7)
    assert.equal(calls.length, 8)
    await dialog
      .locator('.wk-record')
      .filter({ hasText: 'resumed second' })
      .getByRole('button', { name: '移除任务' })
      .click()
    await click('继续队列')
    await close()
    await click('用量与预算')
    await click('预算设置')
    await fill('每日上限（美元）', '0.0001')
    await click('保存预算')
    await close()
    await click('提示词工具')
    await click('AI 助手', dialog)
    await click('调用 AI 助手', dialog)
    await dialog.getByText(/每日本地预算已达/).waitFor()
    await close()
    assert.equal(calls.length, 8)
    await click('用量与预算')
    await click('预算设置')
    await fill('每日上限（美元）', '1')
    await click('保存预算')
    await close()
    await page.getByRole('combobox', { name: '画质', exact: true }).selectOption('max')
    await click('管理 API Key')
    await click('新增配置')
    await fill('配置名称', 'Second')
    await page.getByPlaceholder('sk-…').fill(secrets[1])
    await click('仅本次使用')
    await dialog.waitFor({ state: 'hidden' })
    await b('管理 API Key').waitFor()
    assert.equal(await page.getByRole('combobox', { name: '画质', exact: true }).inputValue(), 'high')
    await click(/生成图像/)
    await results(8)
    assert.equal(calls.at(-1).i, 1)
    await click('管理 API Key')
    await page.getByLabel('密钥配置').selectOption('main')
    await page.getByPlaceholder('解锁已保存的 API Key').fill('fake-first-password')
    await click('解锁密钥')
    await dialog.waitFor({ state: 'hidden' })
    await b('管理 API Key').waitFor()
    assert.equal(await page.getByRole('combobox', { name: '画质', exact: true }).inputValue(), 'max')
    await click('管理 API Key')
    await dialog.locator('summary').click()
    await page.getByLabel('空闲自动锁定').selectOption('5')
    await click('保存并使用')
    await dialog.waitFor({ state: 'hidden' })
    await page.evaluate(() => {
      const original = Date.now
      Date.now = () => original() + 310000
      document.dispatchEvent(new Event('visibilitychange'))
      Date.now = original
    })
    await click('解锁 API Key')
    await page.getByPlaceholder('解锁已保存的 API Key').fill('fake-first-password')
    await click('解锁密钥')
    await dialog.waitFor({ state: 'hidden' })
    const other = await context.newPage()
    await other.goto(origin)
    await b('解锁 API Key', other).click()
    await other.getByPlaceholder('解锁已保存的 API Key').fill('fake-first-password')
    await b('解锁密钥', other).click()
    await b('管理 API Key', other).waitFor()
    await click('管理 API Key')
    await click('立即锁定')
    await b('解锁 API Key', other).waitFor()
    const data = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))
    for (const secret of [...secrets, 'fake-first-password']) assert(!data.includes(secret))
    await other.close()
    await click('解锁 API Key')
    await page.locator('dialog summary').first().click()
    await click('清除本站所有本地数据')
    await b('配置 API Key').waitFor()
    assert.equal(
      await page.evaluate(
        () => Object.keys(localStorage).filter((k) => /request\/|:key:v1/.test(k)).length,
      ),
      0,
    )
    assert.deepEqual(errors, [])
    console.log(
      width,
      'templates, budget, pause, sort, queue, combinations, ZIP, retry, cost records, profiles, locking, clear OK',
    )
  } catch (e) {
    console.log(
      width,
      errors,
      calls.length,
      await page
        .locator('body')
        .innerText()
        .then((t) => t.slice(-780)),
    )
    await shot('failed')
    throw e
  } finally {
    await context.close()
  }
}
