# gpt-image-webui

[English](README.md) · **简体中文**

一个可以自己部署的 GPT Image 2.6 生图工作台。支持 4K 出图、参考图编辑、局部重绘和本机加密作品库。使用自己的 OpenAI 项目，在 Vercel 上运行，无需另外开通数据库或认证服务。

[在线体验工作台](https://gpt-image-demo.ailoha.com) · [部署到 Vercel](#部署到-vercel) · [本地运行](#本地运行)

演示站使用同一套应用，无需登录。可以浏览示例、试用提示词工具和调整参数。站点未配置 API 密钥，生图、编辑、对话和 AI 助手均已禁用。

![中文工作台、分辨率选项和灵感画廊](docs/studio-zh-CN.jpg)

## 部署到 Vercel

下方两个按钮都先部署轻量版。如需离开页面后继续生成，请再[开启后台生成](#开启后台生成)。两种部署方式均支持[手机保存到相册](#手机保存到相册)。

**推荐使用密码保护。** 点击下方按钮创建自己的副本，在 Vercel 填写两个变量。

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui&env=OPENAI_API_KEY,ACCESS_PASSWORD&envDescription=%E5%A1%AB%E5%86%99%20OpenAI%20%E9%A1%B9%E7%9B%AE%E5%AF%86%E9%92%A5%E5%92%8C%E7%8B%AC%E7%AB%8B%E5%AF%86%E7%A0%81%E3%80%82%E5%AF%86%E7%A0%81%E4%B8%BA%2012%20%E8%87%B3%20256%20%E4%B8%AA%E5%AD%97%E7%AC%A6%E3%80%82%E5%90%AB%E6%B1%89%E5%AD%97%E6%97%B6%EF%BC%8C%E6%B1%89%E5%AD%97%E3%80%81%E6%A0%87%E7%82%B9%E5%92%8C%E5%85%A8%E8%A7%92%E7%AC%A6%E5%8F%B7%E5%90%88%E8%AE%A1%E6%BB%A1%208%20%E4%B8%AA%E4%B9%9F%E5%8F%AF%E3%80%82&envLink=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui%2Fblob%2Fmain%2FREADME.zh-CN.md%23%E7%8E%AF%E5%A2%83%E5%8F%98%E9%87%8F)

1. 在 OpenAI 创建[专用项目密钥](https://platform.openai.com/api-keys)，授予图片生成和编辑权限。先确认[所属组织和可用额度](https://platform.openai.com/settings/organization/billing/credit-grants)。
2. 将密钥填入 `OPENAI_API_KEY`，另外给 `ACCESS_PASSWORD` 设置独立且难猜的密码。密码至少 12 个字符。含有汉字时，汉字、标点和全角符号合计达到 8 个即可。总长度不超过 256 个字符。请勿将两者写入代码、Git 或 `VITE_*` 变量。
3. 部署完成后打开自己的站点，用密码登录。在「设置 → 检测连接」可以检查模型列表。这一步需要读取模型的权限，不会生成图片，也不能确认实际生图权限或余额。
4. 建议先选 1024 × 1024、低画质、1 张，完成后到 [Usage](https://platform.openai.com/usage) 核对项目用量。

<details>
<summary>免登录部署，允许所有访客使用</summary>

如果只供浏览，将仓库导入独立的 Vercel 项目，保留仓库根目录作为构建目录。在 Production 只设置 `ALLOW_PUBLIC_ACCESS=true`，重新部署即可。不要设置 `OPENAI_API_KEY`、`ACCESS_PASSWORD` 或 GitHub 登录凭据。不要用占位密钥，认证失败前提示词和图片仍可能发往 OpenAI。

**下方按钮用于开放生图。配置有效密钥后，任何能打开站点的人都可以消耗你的 OpenAI 额度。** 建议使用独立项目，监控账单并设置平台级限流。浏览器预算和单个函数实例的频率限制都无法保证全站总支出上限。

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui&env=OPENAI_API_KEY,ALLOW_PUBLIC_ACCESS&envDescription=%E5%85%AC%E5%BC%80%E9%83%A8%E7%BD%B2%E4%BC%9A%E6%B6%88%E8%80%97%E4%BD%A0%E7%9A%84%E9%A2%9D%E5%BA%A6%E3%80%82%E5%A1%AB%E5%85%A5%20OpenAI%20%E9%A1%B9%E7%9B%AE%E5%AF%86%E9%92%A5%EF%BC%8C%E5%B9%B6%E5%B0%86%20ALLOW_PUBLIC_ACCESS%20%E8%AE%BE%E4%B8%BA%20true%E3%80%82&envLink=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui%2Fblob%2Fmain%2FREADME.zh-CN.md%23%E7%8E%AF%E5%A2%83%E5%8F%98%E9%87%8F)

填写自己的项目密钥，并在 `ALLOW_PUBLIC_ACCESS` 中明确输入 `true`。不要同时配置密码或 GitHub 凭据。公开模式每次图片请求限一张、标准审核和本地输入，禁用远程引用、状态续编、自选 SVG 编写模型、临时文件上传和模型列表查询。重复请求仍会产生费用。

</details>

## 选择部署方式

| | 轻量版 | 后台生成版 |
| --- | --- | --- |
| 部署步骤 | 使用上方任一部署按钮 | 先完成一键部署，再连接私有存储并开启后台任务 |
| 额外服务 | 无 | Vercel Queues 与私有 Vercel Blob |
| 离开页面 | 生成期间保持页面打开 | 看到“后台已接收”后即可离开 |
| 流式预览 | 支持符合条件的单张图片 | 只取回成图 |
| 作品库 | 本机保存，可选加密 | 同一本机作品库，自动取回结果 |

### 开启后台生成

1. 在 Vercel 项目的 **Storage** 中新建 **Private** 类型的 [Blob 存储](https://vercel.com/docs/vercel-blob/private-storage)，连接到 **Production**。优先选择与函数相同的地区。保留平台自动提供的服务端变量 `BLOB_READ_WRITE_TOKEN` 或配合 OIDC 使用的 `BLOB_STORE_ID`。如需在预览环境使用后台生成，请单独配置存储。
2. 在 **Production** 添加 `BACKGROUND_JOBS=true`，然后重新部署。`vercel.json` 已配置[队列触发器](https://vercel.com/docs/queues/quickstart)，由 `api/worker.js` 执行任务。无需另装数据库、定时器或常驻服务。留意套餐的[队列用量](https://vercel.com/docs/queues/pricing)、[存储用量](https://vercel.com/docs/vercel-blob/usage-and-pricing)和函数限制。
3. 登录后打开「访问与设置」。配置齐全时「后台生成」默认开启。想看实时预览，可在当前浏览器关闭开关。未配置开关或存储凭据时使用轻量版。断开存储、迁移域名或轮换服务端凭据前，请先取回未完成的作品。

### 离开页面和取回结果

- 点击生成，等到出现 **“后台已接收”** 后再锁屏、切换应用或关掉标签页。上传中的图片、仍在浏览器等待的任务需要保持页面打开。批量创作请等到每项都已接收或完成。「生成时保持屏幕常亮」默认关闭，系统可能拒绝常亮请求。
- 请在**提交后 24 小时内，用原设备的同一浏览器和用户配置打开原网址**。登录过期时重新登录，加密作品库需要先解锁。网站自动查询原任务，默认将成图保存到本机作品库。清除网站数据、关闭无痕会话或更换浏览器都可能丢失取回凭据。
- 每项任务有独立编号和私密取回凭据。队列去重与[条件写入](https://vercel.com/docs/vercel-blob#conditional-writes)共同防止重复执行。刷新页面会查询原任务。上游响应丢失或函数超时仍可能发生已计费却没有成图的情况，网站不会自动重发这次付费请求。「停止等待」只停止本页查询，可在队列点「查询原任务」或稍后重新访问。手动重新生成会发起新的付费请求。
- 后台模式支持文生图、图片编辑和对话生图。提示词助手仍在前台运行。浏览器批量创作逐项调用普通 API，按标准价格计费。后台函数的单次运行上限为 300 秒，其中会预留保存结果的时间。

### 手机保存到相册

在触屏设备上，打开生成结果、大图查看器或作品库，点「保存到相册」。iPhone 选择「打开系统分享 → 存储图像」。安卓可选择支持导入图片的相册应用。也可以长按弹窗中的原尺寸图片，使用浏览器提供的保存选项。[系统分享](https://developer.mozilla.org/zh-CN/docs/Web/API/Navigator/share)需要 HTTPS 和手动点击，菜单由系统和浏览器决定，网页不能静默写入手机相册。

PNG、JPEG 和 GIF 直接分享图片文件。为兼容相册，WebP 和经过安全清理的 SVG 会生成 PNG 副本。「下载原文件」保留常规下载格式。本机作品库和手机相册分别保存。

## 使用工作台

- **普通模式** 可以设置提示词、参考图、比例、分辨率、画质和格式。「4K 横版」为 3840 × 2160，「4K 竖版」为 2160 × 3840。选好比例后点「最高」可选择该比例的最大尺寸，正方形最高 2880 × 2880。
- **高级模式** 支持遮罩重绘、局部合成、多轮续编、对话创作、提示词模板、批量队列、参数对比和费用估算。队列逐项提交普通 API 请求，按标准价格计费。功能开放情况取决于项目权限。
- **界面语言** 首次打开默认英文。在登录页点击地球图标，或进入「Settings → Interface language」，可选英语、简体中文、繁体中文、日语和西班牙语。当前域名下的浏览器会记住选择，切换时保留输入内容和正在执行的任务。
- **作品库** 默认将新作品保存到本机。在「高级 → 作品库 → 存储与备份」可启用加密、导出和恢复。跨域名或设备迁移时，请先在原站点导出。备份文件未加密，需要妥善保管。作品库口令和网站登录密码应分开设置。

## 环境变量

在 Vercel 项目「Settings → Environment Variables」配置。建议把密码、API Key 和客户端密钥的类型设为 [Secret](https://vercel.com/docs/environment-variables/sensitive-environment-variables)，只用于 Production。Secret 保存后无法回看，请先在密码管理器中保存密码。**变更后重新部署才会生效。** 切换访问模式或轮换密钥时，也请检查旧部署的访问权限。

| 变量 | 用途 |
| --- | --- |
| `OPENAI_API_KEY` | 仅供服务端使用。只供浏览时留空，生图、编辑、对话和 AI 助手需要有效密钥。 |
| `ACCESS_PASSWORD` | 设置网站访问密码。使用独立随机密码，不可与 API Key 相同。 |
| `ALLOW_PUBLIC_ACCESS` | 仅当值为 `true` 且未配置密码和 GitHub 凭据时允许公开访问。缺少访问配置或配置冲突时会关闭访问。 |
| `SITE_ORIGIN` | GitHub 认证的正式 HTTPS 域名，例如 `https://studio.example.com`。 |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`GITHUB_USER_ID` | GitHub 登录所需。用户 ID 须填获准账号的数字编号。 |
| `BACKGROUND_JOBS` | 可选。连接私有 Blob 存储后设为 `true`，启用后台生成。 |
| `ANALYTICS_ENABLED` | 可选。私人站点配置 GitHub 登录并连接私有 Blob 后，设为 `true` 开启[全站访问与用量](#全站访问与用量)。 |
| `BLOB_READ_WRITE_TOKEN` 或 `BLOB_STORE_ID` | 连接私有存储后由平台提供。使用存储 ID 时搭配 Vercel OIDC。请勿加 `VITE_` 前缀。 |
| `OPENAI_ORG_ID`、`OPENAI_PROJECT_ID` | 可选。项目需要指定组织或项目请求头时填写。 |
| `OPENAI_TEXT_MODELS` | 可选。对话和提示词助手的主模型白名单，英文逗号分隔。默认 `gpt-5.4-mini,gpt-5.4`，需开放 Responses API 权限。 |
| `SESSION_SECRET`、`SESSION_VERSION` | 可选。前者用于会话签名，后者用于控制会话版本。修改版本并重新部署后，旧 Cookie 无法用于新部署。 |

### 登录入口消失时

密码和 GitHub 登录分别校验。密码不符合要求时，配置有效的 GitHub 登录仍可使用。私人站点没有任何有效的登录方式时会保持锁定。公开访问与登录凭据同时配置时，即使凭据无效，也不会开放访问。

`ACCESS_PASSWORD` 需填单行文本，按 Unicode 码点计数，生僻汉字也只算一个。登录时要区分全角和半角，例如「！」和「!」是不同的字符。首尾空格不计入最低长度，登录时仍需逐字匹配，建议不要添加首尾空格。在 Production 环境保存修改后，重新部署即可生效。

### GitHub 登录

1. 部署站点，取得稳定的 HTTPS 域名。注册 [GitHub OAuth App](https://github.com/settings/applications/new)，也可使用支持用户授权的 GitHub App。无需申请代码仓库权限。
2. Homepage URL 填站点地址。Callback URL 填 **`https://studio.example.com/api/auth?op=callback`**，把示例域名换成自己的域名，保留问号及后面的参数。
3. 配置 `SITE_ORIGIN` 和上表中的三个 `GITHUB_*` 变量。访问 `https://api.github.com/users/你的用户名`，查找数字字段 `id`。通过 GitHub 登录时，只允许这个账号进入。
4. 想保留两种登录方式就留着 `ACCESS_PASSWORD`，只想用 GitHub 登录就移除密码。移除 `ALLOW_PUBLIC_ACCESS` 并重新部署。GitHub 登录完成后会回到正式域名。

## 全站访问与用量

默认关闭。私人站点先配置 [GitHub 登录](#github-登录)，将 **Private** 类型的 Vercel Blob 存储连接到 Production，添加 `ANALYTICS_ENABLED=true` 后重新部署。可复用后台任务的私有存储，也可单独启用统计。无需接入第三方统计平台。

打开「设置 → 全站访问与用量」，或访问正式域名下的 `/analytics`。只有绑定的 GitHub 账号可以读取统计。使用密码登录的用户仍可正常创作。公开部署和本地 Vite 环境不记录这些数据。

- 按本地时间查看今天、近 7 天或近 30 天。每次打开或刷新首页计一次访问，包括看到登录页。设备按登录会话分组，同一设备重新登录会单独列出。
- AI 请求包含前后台生图、编辑、对话创作和提示词助手。流式预览、查询进度、重复投递同一任务和下载结果不会增加请求次数。图片数按上游返回的最终图片计。Token 只汇总已返回的用量，费用只估算图片模型部分。超时、存储故障或用量缺失可能造成统计不完整，实际账单以 [OpenAI Usage](https://platform.openai.com/usage) 为准。
- 私有日志仅显示近 30 天内最新的 1,000 条记录，包含时间、登录方式与结果、会话标记、设备和浏览器类型、完整 IP 地址、IP 对应的大致国家或地区、省州和城市、操作、请求的模型与尺寸、结果及用量。统计不保存原始浏览器标识、登录凭据、提示词或图片。请提前告知使用者，并留意 [Blob 操作用量](https://vercel.com/docs/vercel-blob/usage-and-pricing)。
- 「最近登录的设备」和「活动记录」按 [Vercel 的 IP 定位信息](https://vercel.com/docs/headers/request-headers#x-vercel-ip-country-region)显示国家或地区、省州和城市，只展示可用的层级。使用 VPN、中继或移动网络时，可能显示网络出口所在地。应用通过[本地地名表](server/places/README.md)转换名称，不向外部服务查询访客 IP，也不请求设备定位。旧记录保留当时的精度。
- 新记录保存 [Vercel 提供](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for)的完整 IPv4 或 IPv6 地址。以 `*` 或 `/48` 结尾的旧记录只保存了网段，无法还原完整地址。
- 移除开关并重新部署即可停止记录。读取时过滤过期记录，写入时清理。停用后的日志从最后一次写入算起设有 [30 天自动到期](https://vercel.com/docs/vercel-blob/using-blob-sdk)，实际删除可能稍晚。原有「用量与预算」只统计本机，清空本机记录不会影响全站统计。

## 请求与隐私

```text
浏览器 → /api/auth   → 校验密码或通过 GitHub 授权
管理员 → /api/analytics → 私有访问与用量记录（可选）
浏览器 → /api/studio → OpenAI Images、Responses、Files 或 Uploads API
浏览器 → /api/jobs   → 私有 Blob 与 Vercel Queues → 后台函数 → OpenAI
浏览器 ← /api/jobs   ← 取回私有结果，本地保存成功后确认清理
```

浏览器请求同一域名的接口。Vercel 函数逐次检查登录状态、操作类型和参数，在服务端添加密钥。OpenAI 收到的网络连接来自站点服务器。提示词、参考图和生成结果会经过部署服务。应用不创建服务器作品库，也不主动记录请求正文。托管平台和上游服务各自的数据政策仍然适用。参见 [OpenAI 密钥安全指南](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)。

- 私人站点使用有效期 12 小时的签名 HttpOnly Cookie，可设置空闲自动退出。退出时会清除当前浏览器的会话，并通知同一域名下的其他标签页。持有访问密码的人都可以使用站点额度。
- 后台模式将校验过的请求暂存在私有 Blob。后台函数领取任务时用状态记录替换输入内容。队列消息只含路由及校验信息。私人站点取回结果时同时检查登录会话和浏览器持有的随机凭据，不生成公开图片链接。
- 原图成功写入 IndexedDB 后，应用确认保存并请求删除临时副本。关闭本机保存、作品库锁定或本机空间不足时，未取回的图片最多可在提交后 24 小时内读取。手动删除临时图片后不会再次取回该图，删除同批全部临时图片后会请求提前清理。应用到期停止提供结果并安排清理，实际删除可能延迟，另有 [Blob 自动到期](https://vercel.com/docs/vercel-blob/using-blob-sdk)兜底。图片删除后会短期保留小型去重记录。OpenAI 自身的保留策略和主动选择的云端续编独立生效。
- 浏览器临时保存任务凭据和设置。本机保存开启时包含提示词，严格保留选区外像素时还会暂存合成所需的首图与遮罩。加密作品库会同时加密这些记录，导出备份不含任务凭据。
- 前台模式的结果和预览通过函数流式返回。能放进单次请求的本地图片直接经本站提交。多张图片合计接近 [Vercel 请求大小限制](https://vercel.com/docs/functions/limitations) 时，私人站点会先征求同意，再分片上传原图。也可取消并在本机缩小图片。文字和编辑状态仍须放进单次请求。
- **已启用后台任务的私人站点** 对合计不超过 150 MB 的本地图片复用本站私有 Blob，即使在浏览器中关闭「后台生成」也适用。服务器核对当前会话的上传凭据，按原顺序将原图提交到编辑或视觉接口，无需 OpenAI Files 和 Uploads 权限。使用后请求删除临时分片，并设置 [Blob 一天自动到期](https://vercel.com/docs/vercel-blob/using-blob-sdk)作为兜底，实际删除可能延迟。
- **轻量私人站点及更大体积的图片组合** 使用 OpenAI 文件服务。单张不超过 3.5 MB 的图片通过 [Files](https://developers.openai.com/api/reference/resources/files/methods/create) 上传，更大的文件通过 [Uploads](https://developers.openai.com/api/reference/resources/uploads/methods/create) 分片上传。这条路径需要项目文件权限，文件设为一小时到期，使用后请求删除。
- 偏好、草稿和个人预算记录保存在本浏览器。作品库加密覆盖本机作品和手动暂存的任务，不覆盖导出的文件、草稿或偏好。旧版浏览器密钥不会被读取或迁移，可在原域名点「移除旧密钥」。
- 停止等待后，上游仍可能完成请求并计费。重试前请检查账单。托管平台和 API 的限制因项目而异，请按需限制访问、减少收集个人信息。

## 本地运行

需要 Node.js 24 和 npm。将示例配置复制为 `.env.local`，填入自己的项目密钥和独立访问密码。

```sh
git clone https://github.com/ailoha/gpt-image-webui.git
cd gpt-image-webui
npm ci
cp .env.example .env.local
npm run dev
```

打开 Vite 显示的本机地址。本地开发和预览使用轻量模式，仅供本机访问。可以运行 `npm run test:recovery` 模拟后台任务，在 Vercel 上验证托管队列。单独发布 `dist/` 静态目录将缺少服务端接口。

```sh
npm test
npm run build
npm run preview
```

`npm run check` 会运行单元测试、生产构建和 Chrome 浏览器测试。浏览器测试需要安装 Chrome，上游 API 均使用模拟响应，无需真实密钥。Vercel 部署时执行单元测试和构建。更多操作见 [API 指南](docs/api.md)和[普通与高级模式指南](docs/workflows.md)。
