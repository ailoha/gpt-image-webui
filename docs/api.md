# gpt-image-webui · GPT Image 2.6 使用与接口指南

模型和计价部分依据 2026 年 12 月 27 日的 OpenAI 文档整理。下文金额均为美元，适用于站点密钥对应的组织。使用前请确认当前项目的模型权限、可用格式和实际余额。[部署说明](../README.zh-CN.md) · [English](../README.md)

## 用 Pro 100 赠送额度画第一张图

1. 在 [Credit grants](https://platform.openai.com/settings/organization/billing/credit-grants) 确认到账金额、到期日和当前组织。切换到同一组织的专用项目，在 [API Keys](https://platform.openai.com/api-keys) 创建个人项目 Key。不要使用组织管理员 Key。
2. 在 Vercel 的 Production 环境变量中配置 `OPENAI_API_KEY` 和独立的 `ACCESS_PASSWORD`，重新部署并登录。首次访问默认英文，可在登录页的地球图标切换语言。「设置 → 检测连接」只读取模型列表，不生成图片，也无法验证剩余额度。
3. 先用 **Flare、1024 × 1024、低画质、1 张、PNG、关闭预览** 试构图。用清晰的描述限定主体、位置与光线。比如“正方形海报，一只蓝色搪瓷杯放在窗台左下角，斜射的晨光在白墙上留下树影，右上方留白，不出现文字。”
4. 满意后可点「继续编辑」，把成图设为新参考并重写提示词。点「复用参数」可恢复提示词、设置及可用的参考图与图层。重要作品及时下载。在 [Usage](https://platform.openai.com/usage) 按项目和日期核对用量。更多操作见[普通与高级模式指南](workflows.md)。

[官方订阅额度指南](https://developers.openai.com/api/docs/guides/chatgpt-api-credits)明确覆盖 Images API 生图与编辑。Pro 100 每个完整月度账期对应 100 美元，首次按账期剩余时间折算。符合条件且权益仍有效时，续费自动发放，当期未用金额到期失效。**赠送额度用完后会接着使用已购余额**。如果只想用赠额，请同时检查自动充值和项目消费限制。用量报表显示的 API 费用与实际现金扣款可能不同，详见[订阅权益说明](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions)。

## 选模型、画质和复杂度

两款模型都能从文字生成图片，也能基于图片编辑。本网站在每次请求中明确指定所选模型。

| 场景 | 推荐组合 | 原因 |
| --- | --- | --- |
| 试配色、构图和风格 | [Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) · `gpt-image-2.6-flare`，`quality=low` | 快速尝试不同方向 |
| 换一处颜色、背景或标牌 | Flare 或 Sunburst，`complexity=low` | 将要求集中在一个改动上，减少不必要的变化 |
| 产品细节、密集文字、多物体布局 | [Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst) · `gpt-image-2.6-sunburst`，`quality=high`、`complexity=high` | 侧重细节和位置关系。仍需人工校对文字、数量和比例 |

- **画质 `quality`** 决定渲染细节，可选 `auto`、`low`、`medium`、`high`、`xhigh`、`max`。API 默认 `auto`，本网站首次使用选 `high`。固定画质、尺寸和张数有利于预估输出成本。
- **复杂度 `complexity`** 控制渲染前的规划量，可选 `low`、`medium`、`high`，两款模型默认 `high`。调高可能延长等待时间或引入多余改动。该参数没有单独附加费。参见[官方图片指南](https://developers.openai.com/api/docs/guides/image-generation)和 [2.6 提示词示例](https://developers.openai.com/api/docs/guides/image-prompting?model=gpt-image-2.6)。

## 实际发送的请求

浏览器通过登录会话向同源的 `/api/studio` 提交前台请求。[后台模式](../README.zh-CN.md#开启后台生成)使用 `/api/jobs` 接收任务、查询进度、取回结果和确认本机保存，由 Vercel 队列触发后台函数。服务端检查操作和参数后访问 `https://api.openai.com`，在服务器内添加项目密钥。下方展示的是发往 OpenAI 的请求内容。

### 文字生图

没有参考图时调用 [`POST /v1/images/generations`](https://developers.openai.com/api/reference/resources/images/methods/generate)。以下示例按本网站初始参数生成一张方图。

```json
{
  "model": "gpt-image-2.6-flare",
  "prompt": "一只蓝色搪瓷杯放在窗台左下角，晨光在白墙上留下树影，右上方留白，无文字。",
  "size": "1024x1024",
  "quality": "high",
  "complexity": "high",
  "background": "auto",
  "moderation": "auto",
  "output_format": "png",
  "n": 1
}
```

普通响应的 `data[].b64_json` 是 Base64 编码的图片，本网站解码后预览和下载。GPT Image 无需指定旧版 `response_format`，风格直接写进提示词。内容审核默认 `moderation=auto`。高级模式可选 `low`，同样受平台政策约束。可生成匿名编号或手动填写 `safety_identifier`，请勿填入真实身份或密钥。

### 有参考图时自动切换为编辑

调用 [`POST /v1/images/edits`](https://developers.openai.com/api/reference/resources/images/methods/edit)。普通本地文件使用 `multipart/form-data`，每张图片按顺序放入同名的 `image[]` 字段，可附加 `markup` 或 `mask` 二选一。下面以标注为例。

| 字段 | 示例 |
| --- | --- |
| `model` | `gpt-image-2.6-sunburst` |
| `image[]` 第 1 张 | 原始杯子照片，作为编辑主体 |
| `image[]` 第 2 张 | 陶瓷色板，只提供颜色参考 |
| `markup` | 在首图圈出杯身后由本网站导出的透明 PNG |
| `prompt` | 只把首图红圈内的杯身改成第二张色板的青瓷色。保留杯口、把手、反光、树影和构图。成图不要画出红圈。 |
| 其他参数 | `size=1024x1024`、`quality=high`、`complexity=low`、`output_format=png`、`background=auto`、`n=1` |

可以点「参考图」选文件，或直接拖入、粘贴图片。添加参考图后，点「标注首图」画圈，完成后点「应用标注」。

**输入限制**　最多 16 张 PNG、JPEG 或 WebP，每张小于 50 MB。图片多时还会受总请求大小、浏览器内存及网络限制。默认发送原文件，敏感照片请先在参考图管理中选择移除元数据并检查结果。参见[文件上传参数](https://developers.openai.com/api/reference/python/resources/images/methods/edit)。

**多图与大图**　本站按请求合计体积选择上传方式。接近 [Vercel 单次请求上限](https://vercel.com/docs/functions/limitations) 时，私人站点会先征求同意，每段最多 3.5 MB。可以取消并在本机缩小图片。文字和连续编辑状态仍需放进单次请求。

- 配有后台任务的私人站点会用现有的私有 Blob 暂存合计不超过 150 MB 的本地原图。浏览器关闭「后台生成」后，新任务仍可使用这条上传路径。服务器核对会话凭据和分片长度，按原顺序组装为普通编辑的多文件表单或混合引用、续编和视觉请求的 Base64 数据网址。用完请求删除分片，另设一天自动到期。
- 轻量私人站点及更大的组合使用 [OpenAI Files](https://developers.openai.com/api/reference/resources/files/methods/create) 或 [Uploads](https://developers.openai.com/api/reference/resources/uploads/methods/create)。这条路径需要项目文件权限。服务器提交文件编号并请求在处理后删除，文件有效期设为一小时。

**标注限制**　标注只叠加于第一张图，后续图片用作参考。按图像方向校正后，首图与标注层宽高须完全一致，各自最多 16,777,216 像素。标注层应保留透明像素，本网站要求小于 50 MB。建议用细线圈出目标，在提示词里写明改什么、保留什么。标注仅引导模型，圈外细节也可能变化。参见[标注编辑示例](https://developers.openai.com/api/docs/guides/image-prompting?model=gpt-image-2.6#guide-an-edit-with-markup)。

**局部重绘**　在高级模式给首图绘制或导入 `mask`，使用同尺寸、小于 4 MB 的透明 PNG，完全透明处表示选区。GIF 不支持遮罩。模型可能修改选区外的细节。使用「严格保留未选区域」时，网站在本地用原图与遮罩合成最终 PNG，此时下载的是合成结果。

**混合引用与续编**　含网址、Base64 数据网址、文件 ID 或需要云端保存的编辑走 JSON。图片放入 `images` 数组，每项为 `image_url` 或 `file_id`，云端续编改用 `previous_request_id`。首次 JSON 编辑默认发送 `store=false`。可在高级设置中主动允许保存。支持 `encrypted_edit_state` 的项目还能配对原图续编。详见[官方多轮编辑说明](https://developers.openai.com/api/docs/guides/image-generation#stable-multi-turn-edits)和[本站操作指南](workflows.md#继续编辑同一张图)。

### 分辨率选择

Flare 和 Sunburst 均可指定静态图的输出尺寸。创作台的「分辨率」对应 API 的 `size`，「画质」对应 `quality`。两项独立，可以在低画质下选择 4K，也可以在 1024 × 1024 下使用最高画质。

1. 在「画面比例」旁点「4K 横版」或「4K 竖版」，分别请求 `3840x2160` 或 `2160x3840`。生图和参考图编辑都支持。
2. 如需保持特定画幅，选好比例后点分辨率旁的「最高」。切换预设比例会保留档位并重新计算尺寸。选「自动」交给模型决定比例和尺寸。
3. 如需指定像素值，从「分辨率」选择「自定义宽高」。支持交换宽高、锁定比例、修正和收藏。首图可用时还能匹配尺寸或跟随比例。如果数值不符合限制，页面会提示原因并禁止提交。注意 1080 不能被 16 整除，如需严格的 16∶9，可选 2048 × 1152 或 2560 × 1440。
4. 生成后核对图下或作品详情里的实际尺寸。若返回的位图尺寸与指定值不同，页面会并列显示两者。默认不在本地放大。严格保留选区外像素、手动裁切或导出副本会在本机处理。

下面是网站预设的横版和方图尺寸，竖版将宽高互换。各档位名称仅用于选择像素尺寸，发给 API 的是明确的宽高值。

| 比例 | 标准 | 高清 | 超清 | 最高 |
| --- | --- | --- | --- | --- |
| 1∶1 | 1024 × 1024 | 2048 × 2048 | 2560 × 2560 | 2880 × 2880 |
| 3∶2 | 1536 × 1024 | 2016 × 1344 | 2544 × 1696 | 3504 × 2336 |
| 16∶9 | 1536 × 864 | 2048 × 1152 | 2560 × 1440 | 3840 × 2160 |
| 4∶3 | 1152 × 864 | 2048 × 1536 | 2560 × 1920 | 3264 × 2448 |
| 5∶4 | 1280 × 1024 | 2000 × 1600 | 2560 × 2048 | 3200 × 2560 |
| 3∶1 | 1536 × 512 | 2016 × 672 | 2544 × 848 | 3840 × 1280 |

依据 OpenAI [尺寸和画质说明](https://developers.openai.com/api/docs/guides/image-generation#size-and-quality-options)、[生成接口](https://developers.openai.com/api/reference/resources/images/methods/generate/)与[编辑接口](https://developers.openai.com/api/reference/resources/images/methods/edit/)，静态图的总像素上限是 8,294,400，单边上限 3840。横竖 4K 与最大方图都用满总像素上限。其他画幅按比例取满足单边、总像素和 16 像素步进要求的最大整数尺寸。例如 3∶2 最大为 3504 × 2336，再增加到 3552 × 2368 就会超过总像素限制。

### 尺寸、输出格式和流式预览

| 设置 | 本网站的可用范围与操作建议 |
| --- | --- |
| 提示词与张数 | 提示词最多 32,000 个字符。普通图片每次 1–10 张，首次建议 1 张 |
| 静态尺寸 `size` | `auto` 或 `宽x高`。两边均为 16 的倍数且不超过 3840 像素，宽高比在 1∶3 至 3∶1 之间，总像素数 655,360–8,294,400。常用横版 `1536x1024`、竖版 `1024x1536`、宽屏 `1536x864` |
| 背景 `background` | `auto`、`opaque` 或 `transparent`。抠图优先 PNG、WebP，同时在提示词中要求透明并检查边缘。JPEG 与 GIF 在本站禁用透明背景 |
| 压缩 `output_compression` | 仅 JPEG、WebP 可用，整数 0–100。本网站初始值 95，API 省略时默认为 100。压缩控制文件编码，渲染细节由 `quality` 控制 |
| SVG | 分辨率设置用于参考位图，最终 SVG 是矢量图。适合图标、标志等可缩放图形。限 1 张，关闭流式、预览和压缩。编辑输入仍限上述三种位图。本网站会清理外部引用、样式和活动内容，默认下载清理后的版本。高级查看器可经风险确认后另存原始 SVG |
| 动画 GIF | 单独设置帧分辨率，默认自动，不套用静态图最高档。`frame_count` 为 2–16 帧，`frame_duration_ms` 可填 20–2000 毫秒的整数，发送时四舍五入至 10 毫秒的整数倍。默认 9 帧 × 200 毫秒，循环时长 1.8 秒。关闭流式、预览和压缩。可试 `auto` 或 `512x512`，超出总像素预算时减少帧数、尺寸或张数 |

**SVG 与 GIF 需要项目相应权限。** 通用接口说明推荐透明背景使用 PNG 或 WebP，[2.6 专页的 SVG 示例](https://developers.openai.com/api/docs/guides/image-prompting?model=gpt-image-2.6#generate-svg-output)另明确支持透明 SVG，因此本网站也保留这个组合。若项目开启了 SVG 编写模型选择，API 要求指定 `svg.model`。选择 SVG 后，可填写项目支持的 SVG 编写模型 ID，生成使用 `svg.model`，编辑使用 `svg[model]`。高级模式还可选择编写模型支持的推理强度，使用 `svg.reasoning.effort` 或 `svg[reasoning][effort]`。未开启该权限请留空。GIF 使用单独的帧尺寸和总像素限制，详见[输出格式说明](https://developers.openai.com/api/docs/guides/image-generation#generate-animated-gif-output)。

**流式预览**　先关闭「后台生成」。单张 PNG、JPEG 或 WebP 选择 1–3 张预览时发送 `stream=true` 和 `partial_images`。普通模式关闭预览时使用普通响应。高级模式可单独选「流式传输」和 0 张预览，只收最终结果。对话和本地状态续编关闭流式。服务器通过 SSE 发送事件，生成与编辑分别使用 `image_generation` 和 `image_edit` 前缀。以 `.partial_image` 更新预览，收到 `.completed` 后才保存成图。成图可能提前到达，预览数量会少于请求值。取消会中止浏览器等待，已经发生的 API 用量仍可能计费。

## 怎么看费用

[Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) 和 [Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst) 的标准单价相同。每百万 token 的文本输入为 5 美元、图片输入为 8 美元、图片输出为 30 美元。模型页另列缓存输入价格，本网站估算不假设缓存命中。标注编辑没有额外的固定标注费。每张实际返回的预览增加 100 个图片输出 token，约 0.003 美元。SVG 还会发生编写模型的费用。

以 **1024 × 1024、单张、无预览** 为例，按[本网站的输出估算](../src/api.ts)计算，仅供比较画质档位。

| 画质 | low | medium | high | xhigh | max |
| --- | ---: | ---: | ---: | ---: | ---: |
| 预计图片输出 token | 824 | 1,449 | 1,756 | 3,122 | 7,024 |
| 预计输出费用（美元） | 0.02472 | 0.04347 | 0.05268 | 0.09366 | 0.21072 |

- **请求前**只估输出费用，按张数及请求的预览数计算，另计提示词和参考图输入。尺寸或画质为 `auto`、输出 GIF 或 SVG 时，本网站跳过预估。
- **请求后**若普通位图或流式成图返回完整、相互吻合的 `usage` 统计，按文本输入、图片输入、图片输出分别计价。可确认缓存命中数量时分开计价。同一请求的多张图片共享一次费用。SVG 编写模型、对话主模型或用量不完整时不能据此推算全部费用，部分记录仅提供估值。
- 请用[官方估算器](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs)交叉比较，最终用量与余额分别查看 [Usage](https://platform.openai.com/usage) 和 [Credit grants](https://platform.openai.com/settings/organization/billing/credit-grants)。本网站不读取账单。

## 后端密钥与本机保存

站点按 [OpenAI 密钥安全指南](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)在服务端保管项目密钥。浏览器只向本站发送登录信息和创作请求，GitHub 登录会跳转到 GitHub 授权。生图、参考图、编辑状态和结果经过部署服务器。应用不主动记录请求正文，不建立云端作品库。后台模式会暂存输入与结果到私有 Blob，成功写入本机后清理结果，取回期限为提交后 24 小时。请留意服务商各自的数据处理与保存政策。

- 私人站点可选择独立访问密码、限定 GitHub 数字用户 ID，或同时启用两者。授权会话在 12 小时后过期，可手动退出或开启空闲自动退出。若密钥泄露，请立即在 [API Keys](https://platform.openai.com/api-keys) 撤销并更新服务端环境变量，重新部署。旧部署也要检查。
- 生成偏好、主题、语言、本机预算、模板和可选草稿按浏览器和域名保存。作品库默认使用 IndexedDB，参考图和连续编辑状态需单独启用保存。加密作品库可保护本机保存的作品与暂存任务，不能保护导出的备份或其他明文设置。
- 迁移域名时先在原域名通过「高级 → 作品库 → 存储与备份」导出，再去新域名恢复。不会自动读取或上传旧版保存的 Key。可手动移除旧密钥。
- 私人站点可选配[全站访问与用量](../README.zh-CN.md#全站访问与用量)。`/api/analytics` 只允许正式域名上通过指定 GitHub 账号登录的管理员读取。每条活动的可选字段 `country`、`region`、`city` 来自 [Vercel 请求头](https://vercel.com/docs/headers/request-headers#x-vercel-ip-country-region)。其中 `region` 是访客 IP 所在的一级行政区代码。响应中的 `places` 只包含本次记录用到的地名翻译。
- 公开部署的访客共享站点额度。服务端限制每次一张、标准审核和本地图片，禁用远程引用、状态续编、临时上传、自选 SVG 模型和读取模型列表。详细配置见[中文部署说明](../README.zh-CN.md#环境变量)。

## 常见问题

| 现象 | 先做什么 |
| --- | --- |
| 401 或 `invalid_api_key` | 会话过期请重新登录。若提示站点密钥失效，请管理员在 Vercel 更新 `OPENAI_API_KEY` 后重新部署 |
| 检测连接返回 403 | `GET /v1/models` 需要 `api.model.read`，与图片请求权限分开。仍可尝试直接生成一张图 |
| 生图返回 403、404 或 `model_not_found` | 检查所属项目的模型权限、组织验证和选定格式是否开放。模型可见也无法保证该次请求一定成功 |
| 400、422 或 413 | 先改为单张 PNG、标准尺寸，检查输入文件、首图和标注的尺寸，再减少参考图或缩小文件 |
| `moderation_blocked` | 检查并调整提示词与输入图片，避免原样重试 |
| 429 且提示额度或消费上限 | `credit_balance_exhausted` 表示余额耗尽。还需区分 `insufficient_quota` 和消费上限，核对组织账单和项目限制 |
| 429 且提示请求频繁 | 降低请求频率，等待后再试。赠送额度不免除模型速率限制 |
| 5xx、连接中断或仅收到预览 | 检查本站网络、函数超时与上游连接，查看[服务状态](https://status.openai.com/)和用量后再决定是否重发，避免重复消费 |

参考[错误代码](https://developers.openai.com/api/docs/guides/error-codes)、[速率与模型可用性](https://developers.openai.com/api/docs/guides/rate-limits)和[项目权限](https://developers.openai.com/api/docs/guides/rbac)。不要向他人提供含授权头的网络记录。

## 对话创作和批量创作

对话创作与 AI 助手通过本站后端调用 [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)，请求设置 `store=false`。对话使用 [image_generation 工具](https://developers.openai.com/api/docs/guides/tools-image-generation)，主模型另计用量。批量创作由本页排队，经后端逐项请求 Images API，按常规价格计费。未接入官方 Batch。详见[操作指南](workflows.md)。
