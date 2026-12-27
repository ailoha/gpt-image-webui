# gpt-image-webui · GPT Image 2.6 使用与接口指南

2026 年 12 月 27 日依据 OpenAI 公开文档和本仓库实现核对。下文的金额均为美元。模型权限、可用格式、实际用量和赠送额度以你的 API 组织为准。

## 用 Pro 100 赠送额度画第一张图

1. 在 [Credit grants](https://platform.openai.com/settings/organization/billing/credit-grants) 确认到账金额、到期日和当前组织。切换到同一组织的专用项目，在 [API Keys](https://platform.openai.com/api-keys) 创建个人项目 Key。不要使用组织管理员 Key。
2. 在工作台打开「API Key 设置」，手动粘贴 Key，首次可选「仅本次使用」。「检测连接」只读取模型列表，不生成图片，也无法验证剩余额度。
3. 先用 **Flare、1024 × 1024、低画质、1 张、PNG、关闭预览** 试构图。用清晰的描述限定主体、位置与光线。比如“正方形海报，一只蓝色搪瓷杯放在窗台左下角，斜射的晨光在白墙上留下树影，右上方留白，不出现文字。”
4. 满意后可点「继续编辑」，把成图设为新参考并重写提示词。点「复用参数」则会恢复原提示词和设置，清空参考图与标注。重要作品及时下载。在 [Usage](https://platform.openai.com/usage) 按项目和日期核对用量。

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

浏览器直连 `https://api.openai.com`，通过 `Authorization: Bearer <项目 Key>` 认证。下方仅展示请求内容，使用时无需手写代码。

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
  "output_format": "png",
  "n": 1
}
```

普通响应的 `data[].b64_json` 是 Base64 编码的图片，本网站解码后预览和下载。GPT Image 无需指定旧版 `response_format`，风格直接写进提示词。网站沿用默认内容安全检查。

### 有参考图时自动切换为编辑

调用 [`POST /v1/images/edits`](https://developers.openai.com/api/reference/resources/images/methods/edit)，使用 `multipart/form-data`。每张图片按顺序放入同名的 `image[]` 字段，可附加一个 `markup` 文件。举例说明各字段的含义。

| 字段 | 示例 |
| --- | --- |
| `model` | `gpt-image-2.6-sunburst` |
| `image[]` 第 1 张 | 原始杯子照片，作为编辑主体 |
| `image[]` 第 2 张 | 陶瓷色板，只提供颜色参考 |
| `markup` | 在首图圈出杯身后由本网站导出的透明 PNG |
| `prompt` | 只把首图红圈内的杯身改成第二张色板的青瓷色。保留杯口、把手、反光、树影和构图。成图不要画出红圈。 |
| 其他参数 | `size=1024x1024`、`quality=high`、`complexity=low`、`output_format=png`、`background=auto`、`n=1` |

可以点「参考图」选文件，或直接拖入、粘贴图片。添加参考图后，点「标注首图」画圈，完成后点「应用标注」。

**输入限制**　最多 16 张 PNG、JPEG 或 WebP，每张小于 50 MB。图片多时还会受总请求大小、浏览器内存及网络限制。本网站直接上传所选原始文件，敏感照片请先自行移除不希望发送的元数据。参见[文件上传参数](https://developers.openai.com/api/reference/python/resources/images/methods/edit)。

**标注限制**　标注只叠加于第一张图，后续图片用作参考。按图像方向校正后，首图与标注层宽高须完全一致，各自最多 16,777,216 像素。标注层应保留透明像素，本网站要求小于 50 MB。建议用细线圈出目标，在提示词里写明改什么、保留什么。标注仅引导模型，圈外细节也可能变化。参见[标注编辑示例](https://developers.openai.com/api/docs/guides/image-prompting?model=gpt-image-2.6#guide-an-edit-with-markup)。

### 分辨率选择

Flare 和 Sunburst 均可指定静态图的输出尺寸。创作台的「分辨率」对应 API 的 `size`，「画质」对应 `quality`。两项独立，可以在低画质下选择 4K，也可以在 1024 × 1024 下使用最高画质。

1. 在「画面比例」旁点「4K 横版」或「4K 竖版」，分别请求 `3840x2160` 或 `2160x3840`。生图和参考图编辑都支持。
2. 如需保持特定画幅，选好比例后点分辨率旁的「最高」。切换预设比例会保留档位并重新计算尺寸。选「自动」交给模型决定比例和尺寸。
3. 如需指定像素值，从「分辨率」选择「自定义宽高」。支持交换宽高。如果数值不符合限制，页面会提示原因并禁止提交。注意 1080 不能被 16 整除，如需严格的 16∶9，可选 2048 × 1152 或 2560 × 1440。
4. 生成后核对图下或作品详情里的实际尺寸。若返回的位图尺寸与指定值不同，页面会并列显示两者。网站直接下载返回的位图，不在本地放大。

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
| SVG | 分辨率设置用于参考位图，最终 SVG 是矢量图。适合图标、标志等可缩放图形。限 1 张，关闭流式、预览和压缩。编辑输入仍限上述三种位图。本网站会清理外部引用、样式和活动内容，下载结果可能与原始 XML 有差异 |
| 动画 GIF | 单独设置帧分辨率，默认自动，不套用静态图最高档。`frame_count` 为 2–16 帧，本网站按指南将 `frame_duration_ms` 限定为 20–2000 毫秒、10 毫秒的整数倍。默认 9 帧 × 200 毫秒，循环时长 1.8 秒。关闭流式、预览和压缩。可试 `auto` 或 `512x512`，超出总像素预算时减少帧数、尺寸或张数 |

**SVG 与 GIF 需要项目相应权限。** 通用接口说明推荐透明背景使用 PNG 或 WebP，[2.6 专页的 SVG 示例](https://developers.openai.com/api/docs/guides/image-prompting?model=gpt-image-2.6#generate-svg-output)另明确支持透明 SVG，因此本网站也保留这个组合。若项目开启了 SVG 编写模型选择，API 要求指定 `svg.model`。在工作台的「高级设置」选择 SVG 后，可填写项目支持的 SVG 编写模型 ID，生成使用 `svg.model`，编辑使用 `svg[model]`。未开启该权限请留空。GIF 使用单独的帧尺寸和总像素限制，详见[输出格式说明](https://developers.openai.com/api/docs/guides/image-generation#generate-animated-gif-output)。

**流式预览**　本网站仅在单张 PNG、JPEG 或 WebP 且选择 1–3 张预览时发送 `stream=true` 和 `partial_images`。选择 0 则使用普通 JSON 响应。服务器通过 SSE 发送事件，生成与编辑分别使用 `image_generation` 和 `image_edit` 前缀。以 `.partial_image` 更新预览，收到 `.completed` 后才保存成图。成图可能提前到达，预览数量会少于请求值。取消会中止浏览器等待，已经发生的 API 用量仍可能计费。

## 怎么看费用

[Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) 和 [Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst) 的标准单价相同。每百万 token 的文本输入为 5 美元、图片输入为 8 美元、图片输出为 30 美元。模型页另列缓存输入价格，本网站估算不假设缓存命中。标注编辑没有额外的固定标注费。每张实际返回的预览增加 100 个图片输出 token，约 0.003 美元。SVG 还会发生编写模型的费用。

以 **1024 × 1024、单张、无预览** 为例，按[本网站的输出估算](../src/api.ts)计算，仅供比较画质档位。

| 画质 | low | medium | high | xhigh | max |
| --- | ---: | ---: | ---: | ---: | ---: |
| 预计图片输出 token | 824 | 1,449 | 1,756 | 3,122 | 7,024 |
| 预计输出费用（美元） | 0.02472 | 0.04347 | 0.05268 | 0.09366 | 0.21072 |

- **请求前**只估输出费用，按张数及请求的预览数计算，另计提示词和参考图输入。尺寸或画质为 `auto`、输出 GIF 或 SVG 时，本网站跳过预估。
- **请求后**普通位图响应若提供完整、相互吻合的 `usage` 统计，可用计价公式 `(文本输入 × 5 + 图片输入 × 8 + 图片输出 × 30) / 1,000,000` 粗估整次请求。多张共享该批费用，不要逐张重复相加。流式、特殊格式或统计不完整时，本网站不据此推算总价。
- 请用[官方估算器](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs)交叉比较，最终用量与余额分别查看 [Usage](https://platform.openai.com/usage) 和 [Credit grants](https://platform.openai.com/settings/organization/billing/credit-grants)。本网站不读取账单。

## 浏览器本地保存和风险

[OpenAI 密钥安全指南](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)建议通过自有后端保管密钥，避免在浏览器中暴露长期 Key。**本网站采用个人手输 Key、静态网页直连 OpenAI 的方式，仅建议在可信设备、可信部署上自用。** Vercel 托管静态资源，应用没有转发请求的后端。生成时浏览器会向 OpenAI 发送 Key、提示词、参数和选中的图片。OpenAI 侧的数据处理遵循[平台数据控制](https://developers.openai.com/api/docs/guides/your-data)。

- 默认 Key 只在本页内存中使用。勾选「在此浏览器加密保存 Key」后，设置至少 8 位独立解锁口令，建议使用密码管理器生成长口令。应用通过 Web Crypto 使用 PBKDF2-SHA256 和 AES-256-GCM，将密文、随机盐和初始化向量写入本机浏览器。应用不保存口令。刷新后需重新解锁，忘记口令可清除后重新输入 Key。
- 「立即锁定」保留本机密文。「清除密钥」移除本页 Key 和本机密文。其他已解锁的标签页请单独关闭。若怀疑泄露，请立即到 [API Keys](https://platform.openai.com/api-keys) 撤销旧 Key 并查看用量。清除本机记录不会撤销平台密钥。
- 加密保护的是保存时的 Key。页面解锁后，恶意脚本、高权限扩展和能访问浏览器的人仍可能读取它。请限制项目权限与消费上限，按需轮换密钥，避免在聊天、截图、日志或代码中粘贴 Key。
- 生成设置保存在 `localStorage`。作品库默认将新作品、提示词和对应参数写入 `IndexedDB`，不保存原始参考图与标注层。以上内容不受 Key 口令加密保护。取消勾选「在本机保存新作品及提示词」后，新作品只保留在本页，已有记录仍保留。存储按网站来源和浏览器配置隔离，不跨设备同步。清理站点数据、无痕会话结束或浏览器回收空间都可能造成丢失。

## 常见问题

| 现象 | 先做什么 |
| --- | --- |
| 401 或 `invalid_api_key` | 检查 Key 是否完整、过期或被撤销。重新输入时只粘贴密钥本身 |
| 检测连接返回 403 | `GET /v1/models` 需要 `api.model.read`，与图片请求权限分开。仍可尝试直接生成一张图 |
| 生图返回 403、404 或 `model_not_found` | 检查所属项目的模型权限、组织验证和选定格式是否开放。模型可见也无法保证该次请求一定成功 |
| 400、422 或 413 | 先改为单张 PNG、标准尺寸，检查输入文件、首图和标注的尺寸，再减少参考图或缩小文件 |
| `moderation_blocked` | 检查并调整提示词与输入图片，避免原样重试 |
| 429 且提示额度或消费上限 | `credit_balance_exhausted` 表示余额耗尽。还需区分 `insufficient_quota` 和消费上限，核对组织账单和项目限制 |
| 429 且提示请求频繁 | 降低请求频率，等待后再试。赠送额度不免除模型速率限制 |
| 5xx、连接中断或仅收到预览 | 检查设备能否访问 OpenAI，查看[服务状态](https://status.openai.com/)和用量后再决定是否重发，避免重复消费 |

参考[错误代码](https://developers.openai.com/api/docs/guides/error-codes)、[速率与模型可用性](https://developers.openai.com/api/docs/guides/rate-limits)和[项目权限](https://developers.openai.com/api/docs/guides/rbac)。不要向他人提供含授权头的网络记录。

## 尚未接入的 API 功能

- **遮罩 `mask`** 用首图同尺寸、小于 4 MB 的 PNG 标出区域，完全透明处提示模型进行修改。遮罩与 `markup` 互斥，GIF 不支持遮罩。本网站画笔发送的是独立标注层。
- **通过 JSON 引用图片** 可使用 `images` 数组传图片 URL、Base64 数据 URL 或文件 ID。本网站采用本地文件表单上传，无需先创建云端文件。
- **连续编辑状态**　[官方多轮编辑说明](https://developers.openai.com/api/docs/guides/image-generation#stable-multi-turn-edits)介绍了两种机制。已开放存储编辑的项目可使用 `previous_request_id` 续改。符合条件的 Sunburst JSON 首次编辑及后续续改默认保存，设置 `store=false` 可跳过该次保存，整组请求 ID 自首次保存起 30 天失效。零数据保留项目可使用与上一张原图配对的 `encrypted_edit_state`，限单张 PNG、JPEG 或 WebP，关闭流式和预览，并省略遮罩与标注。本网站不依赖这两种机制，再次编辑时重新提交图片。
- **对话式调用**　[Responses API 的生图工具](https://developers.openai.com/api/docs/guides/tools-image-generation)适合交给主模型决定何时绘图，另涉及主模型用量。本网站直接调用 Images API，也未接入异步 Batch 任务。
