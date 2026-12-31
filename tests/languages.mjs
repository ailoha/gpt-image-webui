import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer, password } from './site.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const port = 5352
const origin = 'http://127.0.0.1:' + port
const site = await createServer({
  root,
  cacheDir: root + 'node_modules/.language-cache',
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
  logLevel: 'error',
})
let browser
try {
  await site.listen()
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  await Promise.all([1440, 375].map(exercise))
} finally {
  await browser?.close()
  await site.close()
}
async function exercise(width) {
  const wide = width === 1440
  const context = await browser.newContext({
    viewport: { width, height: wide ? 925 : 812 },
    isMobile: !wide,
    hasTouch: !wide,
    locale: 'zh-CN',
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const trouble = []
  const issues = []
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.origin === origin && u.pathname !== '/api/studio') return r.continue()
    trouble.push(u.pathname)
    return r.abort()
  })
  page.on('pageerror', (e) => trouble.push(e.message))
  const shot = async (name) => {
    if (process.env.WEBUI_SHOTS)
      await page.screenshot({ path: process.env.WEBUI_SHOTS + '/' + name + width + '.png', fullPage: true })
  }
  const check = async (label) => {
    const dimensions = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'html,dialog[open],.head,.head>*,.composer,.access-panel,.head button,.primary, .secondary, .wk-bar',
        ),
      ]
        .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 2)
        .map((e) => [e.className, e.scrollWidth, e.clientWidth, e.tagName === 'BUTTON' ? e.innerText : '']),
    )
    if (dimensions.length) issues.push([label, dimensions])
  }
  const lang = page.locator('.language-choice select')
  const switchTo = async (id) => {
    await lang.selectOption(id)
    await page.waitForFunction((v) => document.documentElement.lang === v, id)
  }
  const view = async (name) => {
    await page.locator(name).waitFor()
    await page.evaluate(() => document.fonts.ready)
  }
  try {
    await page.goto(origin)
    await page.getByRole('heading', { name: 'Sign in' }).waitFor()
    assert.equal(await lang.inputValue(), 'en')
    await page.waitForFunction(() => document.querySelector('.access-art img')?.naturalWidth)
    await shot('en-signin')
    for (const [id, title] of [
      ['ja', 'ログイン'],
      ['zh-TW', '登入工作台'],
      ['zh-CN', '登录工作台'],
      ['es', 'Iniciar sesión'],
    ]) {
      await switchTo(id)
      await page.getByRole('heading', { name: title, exact: true }).waitFor()
      await check(id + ' login')
    }
    await page.reload()
    await page.getByRole('heading', { name: 'Iniciar sesión' }).waitFor()
    await switchTo('en')
    const loginStatus = origin + '/api/auth'
    const fallback = (route) =>
      route.fulfill({
        json: {
          configured: true,
          authenticated: false,
          password: false,
          github: true,
          githubOrigin: origin,
          setupIssue: 'password_length',
        },
      })
    await page.route(loginStatus, fallback)
    await page.reload()
    await page.getByRole('link', { name: 'Continue with GitHub' }).waitFor()
    assert.equal(await page.locator('input[name="password"]').count(), 0)
    for (const [id, localized] of [
      ['en', '8 Han characters, punctuation marks'],
      ['zh-CN', '全角符号合计至少 8 个'],
      ['zh-TW', '全形符號合計至少 8 個'],
      ['ja', '全角記号の合計が 8 文字'],
      ['es', 'sumar 8 entre caracteres chinos'],
    ]) {
      await switchTo(id)
      await page.getByText(localized, { exact: false }).waitFor()
      await check(id + ' password issue')
    }
    await switchTo('en')
    await page.unroute(loginStatus, fallback)
    await page.reload()
    await page.getByLabel('Access password', { exact: true }).fill('𠀀'.repeat(257))
    await page.getByRole('button', { name: 'Open studio' }).click()
    await page.getByText('The access password can have at most 256 characters.').waitFor()
    await page.getByLabel('Access password', { exact: true }).fill(password.normalize('NFKC'))
    await page.getByRole('button', { name: 'Open studio' }).click()
    await page.getByText('Incorrect password. Try again.', { exact: true }).waitFor()
    await switchTo('es')
    await page.getByText('Contraseña incorrecta. Inténtalo de nuevo.', { exact: true }).waitFor()
    await switchTo('en')
    await page.getByLabel('Access password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Open studio' }).click()
    await view('#prompt')
    await page.waitForFunction(() => document.querySelector('.stage img')?.naturalWidth)
    const prompt = 'Preserve this draft 保留原文 こんにちは'
    await page.locator('#prompt').fill(prompt)
    for (const id of ['en', 'ja', 'zh-TW', 'zh-CN', 'es', 'en']) {
      await page.locator('.keyButton').click()
      await switchTo(id)
      await check(id + ' settings')
      await page.locator('dialog[open] .inside > .row .icon').first().click()
      assert.equal(await page.locator('#prompt').inputValue(), prompt)
      await check(id + ' home')
      await shot(id + '-studio')
      if (wide && (id === 'en' || id === 'zh-CN') && process.env.DOC_SCREENSHOTS) {
        await page.locator('#prompt').fill('')
        await page.locator('#prompt').blur()
        await page.mouse.move(0, 0)
        await page.screenshot({ path: root + 'docs/studio-' + id + '.jpg', type: 'jpeg', quality: 92 })
        await page.locator('#prompt').fill(prompt)
      }
      if (wide) {
        for (const w of [320, 360, 391, 438, 620, 621, 640, 720, 731, 780, 880, 921, 961, 1080, 1440]) {
          await page.setViewportSize({ width: w, height: 925 })
          await check(id + ' ' + w)
        }
      }
    }
    await page.getByRole('button', { name: 'Advanced mode' }).click()
    await check('Advanced')
    await page.getByRole('button', { name: '4K landscape' }).click()
    await page.getByRole('button', { name: 'Gallery', exact: true }).click()
    await check('Gallery')
    await page.reload()
    await view('#prompt')
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')
    assert.deepEqual(trouble, [])
    if (issues.length) console.log(JSON.stringify(issues.slice(0, 28)))
    assert.equal(issues.length, 0)
    console.log(
      width,
      'English default, five languages, draft, saved preference, 4K and responsive layout OK',
    )
  } catch (e) {
    console.log(
      width,
      'last step',
      await page
        .locator('body')
        .innerText()
        .then((t) => t.slice(0, 480)),
      trouble,
    )
    await shot('language-failure')
    throw e
  } finally {
    await context.close()
  }
}
