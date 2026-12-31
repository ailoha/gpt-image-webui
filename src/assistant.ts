import { tr } from './i18n.ts'
import {
  apiError,
  callApi,
  checkInputs,
  identifier,
  imageReference,
  imageSettings,
  readImages,
  readMeta,
  readUsage,
  record,
  RequestError,
  streaming,
  svgSettings,
  validate,
  validateReference,
  type ApiMeta,
  type Auth,
  type Reference,
  type RequestOptions,
  type Result,
  type Settings,
} from './api.ts'

export type ChatTurn = { role: 'user' | 'assistant'; text: string; image?: Blob }
export type ChatOptions = RequestOptions & {
  mainModel: string
  history?: ChatTurn[]
  action?: 'auto' | 'edit' | 'generate'
}
export type AssistantOptions = Auth & {
  mainModel: string
  prompt: string
  instruction: string
  images?: Reference[]
  safety_identifier?: string
}

function mainModel(id: string) {
  const name = identifier(id.trim())
  if (!name || name.startsWith('gpt-image-')) {
    throw new RequestError(tr('请选择支持 Responses 的主模型，图片模型仅用于生图工具。'))
  }
  return name
}

async function message(prompt: string, images: Reference[]) {
  const refs = await Promise.all(images.map(imageReference))
  return {
    role: 'user',
    content: [
      { type: 'input_text', text: prompt },
      ...refs.map((ref) => ({ type: 'input_image', ...ref, detail: 'auto' })),
    ],
  }
}

async function parseResponse(res: Response, model: string) {
  const body = record(await res.json().catch(() => null))
  if (body.error) throw apiError(res.status, body)
  if (!Array.isArray(body.output)) throw new RequestError(tr('对话响应不完整，请核对网络与用量。'))
  const outputs = body.output.map(record)
  const text = outputs
    .filter((x) => x.type === 'message' && Array.isArray(x.content))
    .flatMap((x) => (x.content as unknown[]).map(record))
    .filter((c) => c.type === 'output_text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n')
    .trim()
  const meta: ApiMeta = {
    responseId: identifier(body.id),
    created: readMeta(body).created,
    mainModel: identifier(body.model) ?? model,
    mainUsage: readUsage(body.usage),
    text,
  }
  return { outputs, meta, toolUsage: record(body.tool_usage).image_gen }
}

// Stateless conversation. Keep all storage local, send just the latest eligible
// image and the caller-selected turns. Never reuse a stored Responses ID.
export function chatImage(options: ChatOptions): Promise<Result> {
  return callApi(options, async (send) => {
    const { settings: s, prompt, mask, history = [], action = 'auto' } = options
    const model = mainModel(options.mainModel)
    const images = [...(options.references ?? options.images)]
    if (options.markup || options.previous_request_id || options.encrypted_edit_state || s.store) {
      throw new RequestError(tr('对话创作不支持标注或编辑状态，请切换为普通编辑。'))
    }
    if (s.n !== 1 || streaming(s)) throw new RequestError(tr('对话创作请使用单张并关闭流式传输。'))
    if (!['auto', 'edit', 'generate'].includes(action)) throw new RequestError(tr('请选择对话操作。'))
    const last = history.findLast((h) => h.image)?.image
    const includeLast =
      last &&
      !mask &&
      action !== 'generate' &&
      !images.includes(last as File) &&
      ['image/png', 'image/jpeg', 'image/webp'].includes(last.type)
    if (includeLast) images.push(new File([last], 'previous', { type: last.type }))
    if (action === 'edit' && !images.length)
      throw new RequestError(tr('请先添加一张参考图或生成一张图片再编辑。'))
    const problem = validate(s, prompt, images, undefined, mask)
    if (problem) throw new RequestError(problem)
    await checkInputs(images, undefined, mask)
    const input = history
      .filter((h) => h.text?.trim() && (h.role === 'user' || h.role === 'assistant'))
      .map((h) => ({
        role: h.role,
        content: h.text,
      }))
    const tool = {
      type: 'image_generation',
      action,
      ...imageSettings(s),
      ...svgSettings(s),
      ...(mask && { input_image_mask: await imageReference(mask) }),
    }
    const body = {
      model,
      store: false,
      max_tool_calls: 1,
      // The server builds the instruction. Preserve the role of the last attachment in every locale.
      instructions: includeLast ? 'image-with-previous' : 'image',
      input: [...input, await message(prompt.trim(), images)],
      tools: [tool],
      tool_choice: { type: 'image_generation' },
      ...(s.safety_identifier && { safety_identifier: s.safety_identifier }),
    }
    const res = await send('responses', JSON.stringify(body))
    return chatResult(res, model, s)
  })
}

export async function chatResult(res: Response, model: string, s: Settings) {
  const { outputs, meta, toolUsage } = await parseResponse(res, model)
  const calls = outputs.filter((x) => x.type === 'image_generation_call')
  const first = calls.find((x) => x.result && !x.error && x.status !== 'failed')
  if (!first) {
    const failure = calls.find((x) => x.error)
    if (failure) throw apiError(res.status, failure)
    throw new RequestError(tr('对话未返回图片，请检查主模型的生图工具权限或调整指令。主模型可能已计费。'))
  }
  const info = readMeta({ ...first, usage: toolUsage ?? first.usage })
  if (typeof first.revised_prompt === 'string') info.revisedPrompt = first.revised_prompt
  if (first.action === 'edit' || first.action === 'generate' || first.action === 'auto')
    info.action = first.action
  return readImages(
    calls.map((c) => ({ b64_json: c.error || c.status === 'failed' ? undefined : c.result })),
    s,
    { ...info, ...meta },
  )
}

export function assistPrompt(options: AssistantOptions): Promise<{ text: string; meta: ApiMeta }> {
  return callApi(options, async (send) => {
    const { images = [], instruction, prompt } = options
    const model = mainModel(options.mainModel)
    if (!instruction.trim() || (!prompt.trim() && !images.length))
      throw new RequestError(tr('请填写提示词或添加参考图。'))
    if (Array.from(prompt.trim()).length > 32000) throw new RequestError(tr('提示词最多 32,000 个字符。'))
    if (images.length > 16) throw new RequestError(tr('最多可添加 16 张参考图。'))
    for (const ref of images) {
      if (typeof ref === 'string') {
        const error = validateReference(ref)
        if (error) throw new RequestError(error)
      } else if (
        !ref.size ||
        ref.size >= 50_000_000 ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(ref.type)
      ) {
        throw new RequestError(tr('请使用小于 50 MB 的 PNG、JPEG 或 WebP 参考图。'))
      }
    }
    await checkInputs(images)
    const res = await send(
      'responses',
      JSON.stringify({
        model,
        store: false,
        instructions: instruction,
        input: [await message(prompt.trim() || tr('请根据参考图完成任务。'), images)],
        safety_identifier: identifier(options.safety_identifier),
      }),
    )
    const { meta } = await parseResponse(res, model)
    if (!meta.text) throw new RequestError(tr('未收到文本结果，请检查主模型是否支持这类输入。'))
    return { text: meta.text, meta }
  })
}
