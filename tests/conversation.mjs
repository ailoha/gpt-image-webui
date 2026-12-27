import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

// Keep requests completely offline. Only local app files go to the Vite server.
const root = fileURLToPath(new URL('../', import.meta.url))
const port = 5294
const origin = 'http://127.0.0.1:' + port
const server = await createServer({
  root,
  cacheDir: root + 'node_modules/.conversation-cache',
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
  const results = await Promise.allSettled([exercise(1420, 940), exercise(375, 812)])
  for (const r of results)
    if (r.status === 'rejected') {
      console.error(r.reason)
      process.exitCode = 1
    }
} finally {
  await browser?.close()
  await server.close()
}

async function exercise(width, height) {
  const mobile = width < 600
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: mobile,
    isMobile: mobile,
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(6500)
  const key = 'mock-qa-conversation-key'
  const calls = [],
    errors = []
  const usage = {
    input_tokens: 20,
    output_tokens: 50,
    total_tokens: 70,
    input_tokens_details: { image_tokens: 15, text_tokens: 5 },
  }
  const model = 'gpt-image-2.6-sunburst'
  const assistantText = '蓝色花瓶，左侧有一扇窗。'
  const description = '室内静物摄影，白色背景。'
  const turn = '生成完成。'
  let fixtures = []
  page.on('dialog', (d) => d.accept())
  page.on('pageerror', (e) => errors.push(e.message))
  await context.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (url.origin === origin && !req.headers().authorization) return route.continue()
    if (
      url.origin !== 'https://api.openai.com' ||
      !['/v1/images/generations', '/v1/images/edits', '/v1/responses', '/v1/models'].includes(url.pathname)
    ) {
      errors.push('unexpected destination ' + url.origin + url.pathname)
      return route.abort()
    }
    const id = 'req_mock_' + (calls.length + 1)
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers':
        'content-type,authorization,x-client-request-id,openai-project,openai-organization',
      'access-control-expose-headers': 'x-request-id',
      'x-request-id': id,
    }
    if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 })
    const h = req.headers()
    if (
      h.authorization !== 'Bearer ' + key ||
      h.referer ||
      h.cookie ||
      h['openai-project'] !== 'proj_Test' ||
      h['openai-organization'] !== 'org_Test' ||
      !h['x-client-request-id']
    ) {
      errors.push('unexpected auth, project, organization or tracking headers')
      return route.abort()
    }
    if (url.pathname === '/v1/models') return route.fulfill({ headers, json: { data: [{ id: model }] } })
    const raw = req.postDataBuffer()
    if (!raw || raw.includes(key)) {
      errors.push('invalid request body')
      return route.abort()
    }
    const multipart = h['content-type'].startsWith('multipart/form-data')
    const body = multipart
      ? await new Response(raw, { headers: { 'content-type': h['content-type'] } }).formData()
      : req.postDataJSON()
    const i = calls.length
    const image = fixtures[i % fixtures.length]
    calls.push({ body, path: url.pathname, id, client: h['x-client-request-id'], image })
    if (url.pathname === '/v1/responses') {
      const text = body.tools ? turn : body.input[0].content.length > 1 ? description : assistantText
      const output = [{ type: 'message', content: [{ type: 'output_text', text }] }]
      if (body.tools)
        output.push({
          type: 'image_generation_call',
          result: image,
          status: 'completed',
          action: 'edit',
          quality: 'high',
          size: '1024x1024',
        })
      return route.fulfill({
        headers,
        json: {
          id: 'resp_mock_' + i,
          model: body.model,
          output,
          usage: { input_tokens: 10, output_tokens: 21, total_tokens: 31 },
          ...(body.tools && { tool_usage: { image_gen: usage } }),
        },
      })
    }
    const fmt = multipart ? body.get('output_format') : body.output_format
    if (fmt !== 'png') errors.push('unexpected image format')
    return route.fulfill({
      headers,
      json: {
        model,
        created: Math.floor(Date.now() / 1000),
        usage,
        quality: 'high',
        size: '1024x1024',
        background: 'opaque',
        output_format: fmt,
        // First item has a valid PNG signature and IHDR, but no image data.
        data:
          body.n === 2
            ? [{ b64_json: image.slice(0, 56) }, { b64_json: image }]
            : [{ b64_json: image, encrypted_edit_state: 'state-' + id }],
      },
    })
  })
  const btn = (name, src = page) => src.getByRole('button', { name, exact: typeof name === 'string' })
  const click = async (name, src = page) => btn(name, src).click()
  const prompt = page.locator('#prompt')
  const dialog = page.locator('dialog[open]')
  const generate = page.locator('.composer button.generate')
  const layout = async (label) => {
    const sizes = await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('dialog[open]')].map(
        (e) => e.scrollWidth - e.clientWidth,
      ),
    )
    assert.ok(
      sizes.every((n) => n < 2),
      label + ' horizontal overflow at ' + width + 'px: ' + sizes,
    )
  }
  async function submit(text) {
    const n = calls.length
    await prompt.fill(text)
    await generate.click()
    return completed(n)
  }
  async function completed(n) {
    // The app stores one ledger entry per request, including a separate entry for each text task.
    await page.waitForFunction(
      (count) =>
        Object.keys(localStorage).filter(
          (k) =>
            k.includes(':work:request/') &&
            ['完成', '部分成功'].includes(JSON.parse(localStorage.getItem(k)).status),
        ).length === count,
      n + 1,
    )
    assert.equal(calls.length, n + 1)
    const record = await page.evaluate(
      (id) => JSON.parse(localStorage.getItem('gpt-image-webui:work:request/' + id)),
      calls[n].client,
    )
    assert.equal(record.request, calls[n].id)
    if (calls[n].path === '/v1/responses') assert.equal(record.main, 31)
    if (calls[n].path !== '/v1/responses' || calls[n].body.tools) {
      assert.equal(record.count, 1)
      assert.equal(record.text, 5)
      assert.equal(record.images, 15)
      assert.equal(record.output, 50)
      assert.equal(record.cost, 0.001645)
    }
    return calls[n]
  }
  try {
    await page.goto(origin)
    await prompt.waitFor()
    fixtures = await page.evaluate(() =>
      ['#ff3300', '#0000ff', '#009988'].map((color) => {
        const c = document.createElement('canvas')
        c.width = c.height = 1024
        const ctx = c.getContext('2d')
        ctx.fillStyle = color
        ctx.fillRect(0, 0, c.width, c.height)
        return c.toDataURL().split(',')[1]
      }),
    )
    await click('高级模式')
    await click('配置 API Key')
    await page.getByPlaceholder('sk-…').fill(key)
    await dialog.locator('summary').filter({ hasText: '连接与安全设置' }).click()
    await dialog.getByLabel(/Organization ID/).fill('org_Test')
    await dialog.getByLabel(/Project ID/).fill('proj_Test')
    await click('检测连接')
    await dialog.getByText(/模型列表可见/).waitFor()
    await click('仅本次使用')
    await dialog.waitFor({ state: 'hidden' })
    await page.getByLabel('模型', { exact: true }).selectOption(model)
    await click(/高级设置/)
    await page.getByLabel('内容审核').selectOption('low')
    await page.locator('.expertConfig summary').click()
    await page.getByLabel('匿名安全标识', { exact: true }).fill('anon-local')
    await layout('advanced settings')
    const first = await submit('一只花瓶')
    assert.equal(first.path, '/v1/images/generations')
    assert.equal(first.body.moderation, 'low')
    assert.equal(first.body.safety_identifier, 'anon-local')
    assert.equal('store' in first.body, false)
    async function next(kind) {
      await click('继续编辑')
      await click(kind, dialog)
      await dialog.waitFor({ state: 'hidden' })
    }
    await next('本地状态续编')
    assert.equal(await page.getByLabel('生成数量').isDisabled(), true)
    assert.equal(await page.getByLabel('传输方式').isDisabled(), true)
    await layout('local edit')
    const second = await submit('改成黄色')
    assert.equal(second.path, '/v1/images/edits')
    assert.equal(second.body.get('encrypted_edit_state'), 'state-' + first.id)
    assert.equal(second.body.has('store'), false)
    assert.equal(second.body.has('stream'), false)
    assert.equal(
      Buffer.from(await second.body.get('image[]').arrayBuffer()).toString('base64'),
      first.image,
    )
    await next('本地状态续编')
    const third = await submit('换个角度')
    assert.equal(third.body.get('encrypted_edit_state'), 'state-' + second.id)
    assert.equal(
      Buffer.from(await third.body.get('image[]').arrayBuffer()).toString('base64'),
      second.image,
    )
    await next('普通编辑')
    const save = page.getByLabel('允许 OpenAI 保存本次编辑')
    assert.equal(await save.isChecked(), false)
    await save.check()
    const fourth = await submit('保留此编辑')
    assert.equal(fourth.body.store, true)
    assert.deepEqual(fourth.body.images, [{ image_url: 'data:image/png;base64,' + third.image }])
    assert.equal(fourth.body.encrypted_edit_state, undefined)
    assert.equal(fourth.body.previous_request_id, undefined)
    await next('云端请求续编')
    assert.equal(await save.isChecked(), true)
    await layout('stored edit')
    const fifth = await submit('换个背景')
    assert.equal(fifth.body.previous_request_id, fourth.id)
    assert.equal(fifth.body.images, undefined)
    assert.equal(fifth.body.store, true)
    await next('云端请求续编')
    await save.uncheck()
    const sixth = await submit('此轮不保存')
    assert.equal(sixth.body.previous_request_id, fifth.id)
    assert.equal(sixth.body.store, false)
    await next('普通编辑')
    await prompt.fill('花瓶')
    await click('提示词工具')
    await click('AI 助手', dialog)
    await layout('prompt assistant')
    const useAssistant = async (text) => {
      const n = calls.length
      await click('调用 AI 助手', dialog)
      const reply = await completed(n)
      assert.equal(reply.path, '/v1/responses')
      assert.equal(reply.body.tools, undefined)
      assert.equal(reply.body.store, false)
      await page.waitForFunction((t) => document.querySelector('dialog textarea')?.value === t, text)
      return reply.body
    }
    const polish = await useAssistant(assistantText)
    assert.equal(polish.input[0].content.length, 1)
    assert.equal(polish.input[0].content[0].text, '花瓶')
    await dialog.getByLabel('处理方式').selectOption('看图反推')
    const vision = await useAssistant(description)
    assert.equal(vision.input[0].content[1].image_url, 'data:image/png;base64,' + sixth.image)
    await click('使用这段提示词', dialog)
    assert.equal(await prompt.inputValue(), description)
    await click('移除参考图 1')
    await click('对话创作')
    await layout('conversation')
    const firstMessage = '给花瓶添加纹理'
    const newChat = await submit(firstMessage)
    assert.equal(newChat.path, '/v1/responses')
    assert.equal(newChat.body.store, false)
    assert.equal(newChat.body.tools[0].type, 'image_generation')
    assert.equal(newChat.body.tools[0].model, model)
    assert.equal(newChat.body.tools[0].action, 'auto')
    assert.equal(newChat.body.input.length, 1)
    assert.equal(newChat.body.input[0].content.length, 1)
    assert.equal(newChat.body.model, polish.model)
    await btn(/对话记录 · 1 轮/).waitFor()
    await page.getByLabel('对话操作').selectOption('edit')
    const followup = await submit('保留纹理，改变颜色')
    assert.equal(followup.body.tools[0].action, 'edit')
    assert.equal(followup.body.input[0].content, firstMessage)
    assert.equal(followup.body.input[1].content, turn)
    assert.equal(followup.body.input[2].content[1].image_url, 'data:image/png;base64,' + newChat.image)
    assert.equal(followup.body.previous_response_id, undefined)
    await click(/对话记录 · 2 轮/)
    await dialog.getByText(firstMessage).waitFor()
    assert.equal(await dialog.locator('img').count(), 2)
    await layout('history')
    await click('关闭', dialog)
    await click('新对话')
    await btn(/对话记录 · 0 轮/).waitFor()
    await page.getByLabel('对话操作').selectOption('generate')
    const reset = await submit('重新开始')
    assert.equal(reset.body.tools[0].action, 'generate')
    assert.equal(reset.body.input.length, 1)
    assert.equal(reset.body.input[0].content.length, 1)
    await btn(/对话记录 · 1 轮/).waitFor()
    await click('专业生图')
    await page.getByLabel('生成数量').selectOption('2')
    const mixed = await submit('保留成功结果')
    assert.equal(mixed.body.n, 2)
    await page.getByText(/本批保留 1 张/).waitFor()
    await click('用量与预算')
    await click('请求记录', dialog)
    const all = dialog.locator('details')
    assert.equal(await all.count(), calls.length)
    await all.first().locator('summary').click()
    await dialog.getByText('OpenAI 请求 ' + mixed.id, { exact: true }).waitFor()
    await dialog
      .getByText(/部分成功/)
      .first()
      .waitFor()
    await layout('request history')
    const storage = await page.evaluate(() => JSON.stringify(localStorage))
    assert.ok(!storage.includes('state-req_mock_') && !storage.includes(key))
    assert.equal(new Set(calls.map((c) => c.client)).size, calls.length)
    assert.deepEqual(errors, [])
    console.log(
      width,
      'passed encrypted and stored edit chains, stateless image chat, prompt assistance, vision, corrupt batch item, billing, headers (' +
        calls.length +
        ' mock POSTs)',
    )
  } catch (e) {
    console.error(
      width,
      'failed after',
      calls.length,
      'calls',
      errors,
      (await page.locator('body').innerText()).slice(-830),
    )
    throw e
  } finally {
    await context.close()
  }
}
