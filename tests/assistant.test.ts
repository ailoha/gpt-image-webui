import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { chatImage, assistPrompt, type ChatOptions } from '../src/assistant.ts'
import { RequestError } from '../src/api.ts'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const file = new File([Buffer.from(png, 'base64')], 'photo.png', { type: 'image/png' })
const options: ChatOptions = {
  key: 'local-test-only',
  mainModel: 'test-main',
  project: 'proj_123',
  signal: new AbortController().signal,
  settings: {
    model: 'gpt-image-2.6-sunburst',
    complexity: 'medium',
    quality: 'xhigh',
    size: '3840x2160',
    n: 1,
    output_format: 'png',
    output_compression: 95,
    partial_images: 0,
    background: 'auto',
    frame_count: 9,
    frame_duration_ms: 200,
    safety_identifier: 'session-a',
    moderation: 'low',
  },
  prompt: '把背景改成海边',
  images: [],
  onPreview: () => {},
}
const text = {
  type: 'message',
  content: [
    { type: 'output_text', text: '第一段' },
    { type: 'output_text', text: '第二段' },
  ],
}
const payload = {
  id: 'resp_1',
  created_at: 98,
  model: 'test-main-snapshot',
  usage: {
    input_tokens: 11,
    output_tokens: 20,
    total_tokens: 31,
    output_tokens_details: { reasoning_tokens: 2 },
  },
  output: [text],
}
const image = {
  type: 'image_generation_call',
  status: 'completed',
  result: png,
  action: 'edit',
  quality: 'xhigh',
  revised_prompt: '海边，日落',
}
const imageUsage = {
  total_tokens: 110,
  input_tokens: 10,
  output_tokens: 100,
  input_tokens_details: { text_tokens: 6, image_tokens: 4 },
  cached_tokens: 3,
  cached_tokens_details: { cached_image_tokens: 1, cached_text_tokens: 2 },
}
function mock(t: TestContext, reply?: unknown) {
  const calls: { path: string; headers: Headers; body: Record<string, unknown> }[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    calls.push({ path, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) })
    return Response.json(
      reply ?? { ...payload, output: [text, image], tool_usage: { image_gen: imageUsage } },
      { headers: { 'x-request-id': 'req_chat' } },
    )
  })
  return calls
}
test('conversation sends one specific image tool, local context and latest picture to Responses', async (t) => {
  const calls = mock(t)
  const result = await chatImage({
    ...options,
    action: 'edit',
    history: [
      { role: 'user', text: '一只蓝色花瓶' },
      { role: 'assistant', text: '已生成', image: file },
    ],
  })
  assert.equal(calls.length, 1)
  const { path, headers, body } = calls[0]
  assert.equal(path, 'https://api.openai.com/v1/responses')
  assert.equal(headers.get('OpenAI-Project'), 'proj_123')
  assert.equal(headers.get('Authorization'), 'Bearer ' + options.key)
  assert.equal(JSON.stringify(body).includes(options.key), false)
  assert.equal(body.model, options.mainModel)
  assert.equal(body.store, false)
  assert.equal(body.max_tool_calls, 1)
  assert.equal(body.safety_identifier, 'session-a')
  assert.deepEqual(body.tools, [
    {
      type: 'image_generation',
      action: 'edit',
      model: 'gpt-image-2.6-sunburst',
      complexity: 'medium',
      quality: 'xhigh',
      size: '3840x2160',
      background: 'auto',
      output_format: 'png',
      moderation: 'low',
    },
  ])
  assert.deepEqual(body.tool_choice, { type: 'image_generation' })
  assert.deepEqual(body.input, [
    { role: 'user', content: '一只蓝色花瓶' },
    { role: 'assistant', content: '已生成' },
    {
      role: 'user',
      content: [
        { type: 'input_text', text: options.prompt },
        { type: 'input_image', image_url: 'data:image/png;base64,' + png, detail: 'auto' },
      ],
    },
  ])
  assert.equal(result.files[0].type, 'image/png')
  assert.equal(result.meta.responseId, 'resp_1')
  assert.equal(result.meta.requestId, 'req_chat')
  assert.equal(result.meta.mainModel, 'test-main-snapshot')
  assert.equal(result.meta.mainUsage?.total_tokens, 31)
  assert.equal(result.meta.mainUsage?.output_tokens_details?.reasoning_tokens, 2)
  assert.equal(result.meta.usage?.total_tokens, 110)
  assert.equal(result.meta.imageCost, (4 * 5 + 2 * 1.25 + 3 * 8 + 2 + 100 * 30) / 1_000_000)
  assert.equal(result.cost, undefined)
  assert.equal(result.meta.text, '第一段\n第二段')
  assert.equal(result.meta.action, 'edit')
  assert.equal(result.meta.revisedPrompt, '海边，日落')
})

test('explicit generate skips prior image while preserving the current requested references', async (t) => {
  const calls = mock(t)
  const output = await chatImage({
    ...options,
    action: 'generate',
    history: [{ role: 'assistant', text: '上轮', image: file }],
    references: ['file-new'],
  })
  assert.equal(output.failed, 0)
  assert.deepEqual((calls[0].body.input as unknown[]).at(-1), {
    role: 'user',
    content: [
      { type: 'input_text', text: options.prompt },
      { type: 'input_image', file_id: 'file-new', detail: 'auto' },
    ],
  })
})

test('prompt assistance has no image tool and can take only a vision reference', async (t) => {
  const calls = mock(t, payload)
  const instruction = '仅返回可直接使用的提示词。'
  const result = await assistPrompt({ ...options, instruction, images: [file], prompt: '' })
  assert.equal(result.text, '第一段\n第二段')
  assert.equal(result.meta.mainUsage?.total_tokens, 31)
  assert.equal(result.meta.usage, undefined)
  assert.equal(result.meta.imageCost, undefined)
  assert.equal(calls[0].body.store, false)
  assert.equal(calls[0].body.instructions, instruction)
  assert.equal('tools' in calls[0].body, false)
  assert.equal(JSON.stringify(calls[0].body).includes(png), true)
  await assistPrompt({ ...options, instruction })
  assert.equal(JSON.stringify(calls[1].body).includes(png), false)
})
test('tool validation prevents unintended calls and incompatible edit states', async (t) => {
  const calls = mock(t)
  await assert.rejects(chatImage({ ...options, mainModel: options.settings.model }), /主模型/)
  await assert.rejects(chatImage({ ...options, action: 'edit' }), /参考图/)
  await assert.rejects(chatImage({ ...options, settings: { ...options.settings, stream: true } }), /流式/)
  await assert.rejects(chatImage({ ...options, markup: file }), /标注/)
  await assert.rejects(chatImage({ ...options, encrypted_edit_state: 'test' }), /状态/)
  await assert.rejects(
    assistPrompt({ ...options, images: ['http://invalid.test'], instruction: '描述图片' }),
    /HTTPS/,
  )
  await assert.rejects(assistPrompt({ ...options, prompt: '', instruction: '优化提示词' }), /提示词/)
  assert.equal(calls.length, 0)
})
test('tool-level errors retain safe support metadata without exposing raw provider messages', async (t) => {
  const calls = mock(t, {
    ...payload,
    output: [
      {
        type: 'image_generation_call',
        error: {
          code: 'moderation_blocked',
          moderation_details: { moderation_stage: 'input' },
          message: options.key,
        },
      },
    ],
  })
  await assert.rejects(chatImage(options), (error: RequestError) => {
    assert.equal(error.code, 'moderation_blocked')
    assert.equal(error.stage, 'input')
    assert.equal(error.requestId, 'req_chat')
    assert.equal(error.message.includes(options.key), false)
    return true
  })
  assert.equal(calls.length, 1)
})
