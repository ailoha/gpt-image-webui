import { createServer as startVite } from 'vite'
import react from '@vitejs/plugin-react'
import { localApi } from '../server/local.mjs'
import assert from 'node:assert/strict'

export const secret = 'mock-server-token-not-a-real-key'
export const password = '本地登录测试！？'
const mocks = new Map()

// Tests don't read .env. Real HTTP requests go through the local adapter and the
// production session/validation code. Only the server's outbound fetch is stubbed.
export function createServer(options, jobStore) {
  const fakeEnv = {
    ...(jobStore && { BACKGROUND_JOBS: 'true', BLOB_STORE_ID: 'test-store' }),
    ACCESS_PASSWORD: password,
    OPENAI_API_KEY: secret,
    OPENAI_ORG_ID: 'org_Test',
    OPENAI_PROJECT_ID: 'proj_Test',
    GITHUB_CLIENT_ID: 'mock-client',
    GITHUB_CLIENT_SECRET: 'mock-secret',
    GITHUB_USER_ID: '42',
    SITE_ORIGIN: 'https://example.invalid',
  }
  return startVite({
    ...options,
    configFile: false,
    envFile: false,
    plugins: [
      ...(options.plugins || []),
      react(),
      localApi(
        fakeEnv,
        (request) => async (to, init) => {
          const handler = mocks.get(request.headers.get('x-test-case'))
          if (!handler) throw Error('No network in UI tests')
          const req = new Request(to, init)
          if (
            new URL(to).origin !== 'https://api.openai.com' ||
            req.headers.get('authorization') !== 'Bearer ' + secret ||
            req.headers.has('cookie') ||
            req.headers.has('referer') ||
            req.headers.get('openai-project') !== 'proj_Test' ||
            req.headers.get('openai-organization') !== 'org_Test' ||
            !req.headers.has('x-client-request-id')
          )
            throw Error('Invalid upstream call')
          return handler(req, new URL(to))
        },
        jobStore,
      ),
    ],
  })
}
export async function mockProvider(context, origin, errors, handle) {
  await context.addInitScript(() => {
    if (!localStorage.getItem('gpt-image-webui:language'))
      localStorage.setItem('gpt-image-webui:language', 'zh-CN')
  })
  const id = crypto.randomUUID()
  mocks.set(id, handle)
  context.once('close', () => mocks.delete(id))
  await context.setExtraHTTPHeaders({ 'X-Test-Case': id })
  await context.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url())
    const h = await request.allHeaders()
    // WebKit can attach HttpOnly cookies after Playwright's interception point.
    // In that case also assert the cookie on arrival at the local server.
    const webkit = context.browser()?.browserType().name() === 'webkit'
    if (
      url.origin !== origin ||
      h.authorization ||
      h['openai-project'] ||
      h['openai-organization'] ||
      (['/api/studio', '/api/jobs'].includes(url.pathname) &&
        (h['x-image-webui'] !== '1' ||
          request.method() !== 'POST' ||
          (!webkit && !h.cookie?.includes('image-session='))))
    ) {
      errors.push('unexpected browser request ' + url.origin + url.pathname)
      return route.abort()
    }
    return route.continue()
  })
}
export async function login(page, checkFailure = false) {
  const field = page.getByLabel('访问密码', { exact: true })
  const enter = page.getByRole('button', { name: '进入工作台', exact: true })
  await field.waitFor()
  assert.equal(await page.locator('#prompt').count(), 0)
  if (checkFailure) {
    await field.fill(password + '-incorrect')
    await enter.click()
    await page.getByText(/访问密码不正确/).waitFor()
    assert.equal(await page.locator('#prompt').count(), 0)
  }
  await field.fill(password)
  await enter.click()
  await page.locator('#prompt').waitFor()
  assert.equal(await page.getByPlaceholder('sk-…').count(), 0)
  assert(!(await page.evaluate(() => document.cookie)).includes('image-session'))
}
