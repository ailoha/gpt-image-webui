import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright-core'
import { fileURLToPath } from 'node:url'
import { createServer } from './site.mjs'
import { placeNames } from '../server/places/index.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const useWebKit = process.env.WEBUI_WEBKIT === '1'
const port = useWebKit ? 5391 : 5359
const origin = 'http://127.0.0.1:' + port
const site = await createServer({
  root,
  cacheDir: root + (useWebKit ? 'node_modules/.analytics-webkit-cache' : 'node_modules/.analytics-cache'),
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
  logLevel: 'error',
})
const ipv4 = '203.0.113.97'
const ipv6 = '2001:0db8:1234:5678:9abc:def0:1234:abcd'
const locations = [
  { country: 'CN', region: 'GD', city: 'Shenzhen' },
  { country: 'US', region: 'CA', city: 'San Francisco' },
  { country: 'CN', region: '11', city: 'Beijing Shi' },
  { country: 'JP', region: '13', city: 'Tokyo' },
  { country: 'CN', region: 'ZJ', city: 'Hangzhou' },
  { country: 'BR', region: 'SP', city: 'São Paulo' },
  { country: 'GB', region: 'ENG', city: 'Newcastle upon Tyne' },
  { country: 'CN', region: 'SH', city: '上海市' },
  { country: 'JP', city: 'Kobe' },
  { country: 'DE', region: 'NW', city: 'Mönchengladbach' },
  { country: 'ES', region: 'PV', city: 'Donostia-San Sebastián' },
  { country: 'NZ', region: 'HKB', city: 'Taumatawhakatangihangakoauauotamateapokaiwhenuakitanatahu' },
  { country: 'JP' },
  {},
  { country: 'CN', region: 'FJ' },
  { country: 'HK', city: 'Hong Kong' },
  { country: 'SG', city: 'Singapore' },
  { country: 'US', region: 'XYZ', city: 'Example City' },
]
const events = Array.from({ length: 48 }, (_, i) => ({
  at: Date.now() - (i === 47 ? 12 * 86400000 : i * 90000),
  action: ['generate', 'visit', 'chat', 'login'][i % 4],
  method: i % 3 ? 'password' : 'github',
  device: i % 3 ? 'iPhone · Safari' : 'Windows · Chrome',
  ...locations[i % locations.length],
  network: i === 12 ? '203.0.113.*' : i === 13 ? '2001:db8:fbaf::/48' : i % 3 ? ipv6 : ipv4,
  session: 's' + (i % 9),
  ...(i % 2 === 0 && {
    state: i === 4 ? 'unknown' : 'ok',
    images: i === 4 ? 0 : 1,
    model: 'gpt-image-2.6-sunburst',
    size: '3840x2160',
    background: true,
    ...(i !== 4 && { tokens: 22045, cost: 0.526 }),
  }),
}))
let browser
try {
  await site.listen()
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({
        channel: 'chrome',
        headless: true,
        args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
      })
  await Promise.all([1440, useWebKit ? 390 : 375, 320].map(exercise))
} finally {
  await browser?.close()
  await site.close()
}
async function exercise(width) {
  const context = await browser.newContext({
    viewport: { width, height: 850 },
    colorScheme: width === 320 ? 'dark' : 'light',
    isMobile: width < 500,
    hasTouch: width < 500,
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  let mode = 'off',
    queries = 0,
    visits = 0
  const issues = []
  page.on('pageerror', (e) => issues.push(e.message))
  await context.route('**/*', async (route) => {
    const r = route.request(),
      u = new URL(r.url())
    if (u.origin === origin && !u.pathname.startsWith('/api/')) return route.continue()
    if (u.origin === origin && u.pathname === '/api/auth') {
      if (r.headers()['x-image-visit']) visits++
      if (mode === 'off') return route.continue()
      return route.fulfill({
        json: {
          authenticated: mode !== 'guest',
          configured: true,
          github: true,
          analytics: true,
          githubOrigin: origin,
          password: true,
          method: mode === 'password' ? 'password' : 'github',
          ready: true,
          scope: 'owner-fixture',
          expires: Math.ceil(Date.now() / 1000) + 7200,
        },
      })
    }
    if (u.origin === origin && u.pathname === '/api/analytics') {
      queries++
      if (mode === 'fail' || mode === 'expired')
        return route.fulfill({ status: mode === 'fail' ? 503 : 401, json: {} })
      return route.fulfill({
        json: {
          current: 's0',
          days: 30,
          limit: 1000,
          events: mode === 'empty' ? [] : events,
          places: mode === 'empty' ? {} : placeNames(events),
        },
      })
    }
    issues.push(u.pathname)
    return route.abort()
  })
  const check = async () => {
    const clipped = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'html,.analytics,.an-panel,.an-stats,.an-tabs,button,.analytics li,.analytics li small,.an-address,.an-place',
        ),
      ]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    )
    assert.deepEqual(clipped, [])
    const footer = await page.locator('main.analytics > p.an-note').innerText()
    assert.match(footer, /30/)
    assert.doesNotMatch(footer, /\*|\/48/)
  }
  const shot = async (name) => {
    if (process.env.WEBUI_SHOTS)
      await page.screenshot({ path: process.env.WEBUI_SHOTS + '/' + name + width + '.png' })
  }
  const open = async (state) => {
    mode = state
    await page.goto(origin + '/analytics')
    await page.locator('main.analytics').waitFor()
  }
  const sections = page.locator('.an-panel')
  const records = sections.nth(2)
  const count = async (el, n) => assert.equal(await el.locator('li').count(), n)
  try {
    await open('off')
    assert.equal(await page.locator('.access-github').count(), 0)
    for (const state of ['guest', 'password']) {
      await open(state)
      assert.equal(
        await page.locator('.access-github').getAttribute('href'),
        origin + '/api/auth?op=github&target=analytics',
      )
      assert.equal(await page.locator('input[type=password]').count(), 0)
      assert.equal(queries, 0)
    }
    await shot('an-gate')
    await open('owner')
    await records.waitFor()
    await count(sections.nth(1), 5)
    await count(records, 15)
    // ICU's localized territory names can differ between WebKit and Chrome.
    const territory = (code, lang = 'en') =>
      page.evaluate(
        ([code, lang]) => new Intl.DisplayNames([lang], { type: 'region' }).of(code),
        [code, lang],
      )
    const cn = await territory('CN')
    for (const panel of [sections.nth(1), records]) {
      const addresses = await panel.locator('.an-address').allTextContents()
      assert(addresses.includes(ipv4) && addresses.includes(ipv6))
      const places = await panel.locator('.an-place').allTextContents()
      assert.deepEqual(places.slice(0, 5), [
        cn + ' · Guangdong · Shenzhen',
        'United States · California · San Francisco',
        cn + ' · Beijing',
        'Japan · Tokyo',
        cn + ' · Zhejiang · Hangzhou',
      ])
    }
    const location = (n) => records.locator('li').nth(n).locator('.an-place')
    assert.equal(await location(5).textContent(), 'Brazil · São Paulo')
    assert.equal(await location(7).textContent(), cn + ' · Shanghai')
    assert.equal(await location(8).textContent(), 'Japan · Kobe')
    assert.equal(await location(12).textContent(), 'Japan')
    assert.equal(await location(13).count(), 0)
    assert.equal(await location(14).textContent(), cn + ' · Fujian')
    const addresses = await records.locator('.an-address').allTextContents()
    assert(addresses.includes('203.0.113.*') && addresses.includes('2001:db8:fbaf::/48'))
    assert.deepEqual((await page.locator('.an-stats strong').allTextContents()).slice(0, 4), [
      '12',
      '24',
      '23',
      '507,035',
    ])
    const longAddress = sections.nth(1).locator('.an-address').filter({ hasText: ipv6 }).first()
    await longAddress.selectText()
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), ipv6)
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await shot('an-en')
    await check()
    await sections.nth(1).locator('.an-more button').first().click()
    await count(sections.nth(1), 9)
    await sections.nth(1).locator('.an-more button').last().click()
    await count(sections.nth(1), 5)
    await records.locator('.an-more button').first().click()
    await count(records, 45)
    assert.equal(await location(15).textContent(), await territory('HK'))
    assert.equal(await location(16).textContent(), 'Singapore')
    assert.equal(await location(17).textContent(), 'United States · Example City')
    await records.locator('.an-more button').first().click()
    await count(records, 47)
    await records.locator('.an-tabs button').last().click()
    await count(records, 15)
    assert.equal(await records.getByText('Page opened').count(), 0)
    await sections.first().locator('.an-tabs button').last().click()
    assert.equal(await records.locator('h2 small').textContent(), '24')
    assert.equal(await page.locator('.an-stats strong').first().textContent(), '12')
    await records.locator('.an-tabs button').first().click()
    assert.equal(await records.locator('h2 small').textContent(), '48')
    for (const lang of ['zh-TW', 'ja', 'es', 'zh-CN']) {
      await page.locator('.language-choice select').selectOption(lang)
      await page.locator('html[lang="' + lang + '"]').waitFor()
      const expected = {
        'zh-TW': '廣東省 · 深圳市',
        ja: '広東省 · Shenzhen',
        es: 'Provincia de Cantón · Shenzhen',
        'zh-CN': '广东省 · 深圳市',
      }[lang]
      await records.locator('.an-place').filter({ hasText: expected }).first().waitFor()
      assert((await sections.nth(1).locator('.an-place').first().textContent()).endsWith(expected))
      await check()
    }
    await page.evaluate(() => window.scrollTo(0, 0))
    const localCN = await territory('CN', 'zh-CN')
    assert.equal(await location(0).textContent(), localCN + ' · 广东省 · 深圳市')
    assert.equal(await location(1).textContent(), '美国 · 加利福尼亚州 · 旧金山')
    assert.equal(await location(2).textContent(), localCN + ' · 北京市')
    assert.equal(await location(3).textContent(), '日本 · 东京都')
    assert.equal(await location(7).textContent(), localCN + ' · 上海市')
    assert.equal(await location(14).textContent(), localCN + ' · 福建省')
    await shot('an-zh')
    assert.equal(queries, 1)
    mode = 'fail'
    await page.getByRole('button', { name: '刷新' }).click()
    await page.getByText('暂时无法读取统计', { exact: false }).waitFor()
    assert.equal(await page.locator('li').count(), 0)
    mode = 'empty'
    await page.getByRole('button', { name: '刷新' }).click()
    await page.locator('.an-empty').first().waitFor()
    mode = 'expired'
    await page.getByRole('button', { name: '刷新' }).click()
    await page.locator('.access-github').waitFor()
    assert.equal(visits, 0)
    mode = 'guest'
    await page.getByRole('link', { name: '返回工作台' }).click()
    await page.locator('.access-form').waitFor()
    assert.equal(await page.getByText(/完整 IP 地址/).count(), 1)
    assert.equal(await page.getByText(/大致省市/).count(), 1)
    assert.equal(visits, 1)
    assert.deepEqual(issues, [])
    console.log(
      width,
      'analytics permissions, localized IP regions and cities, full IPv4/IPv6, old networks, filters, totals, translations, mobile layout and reauthentication OK',
    )
  } catch (e) {
    await shot('an-error')
    console.log(width, issues, (await page.locator('body').innerText()).slice(0, 360))
    throw e
  } finally {
    await context.close()
  }
}
