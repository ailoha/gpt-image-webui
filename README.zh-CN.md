# gpt-image-webui

[English](README.md) · **简体中文**

一个可以自己部署的 GPT Image 2.6 生图工作台。支持 4K 出图、参考图编辑、局部重绘和本机加密作品库。使用自己的 OpenAI 项目，在 Vercel 上运行，无需另外开通数据库或认证服务。

[维护者的私人站点](https://gpt-image.ailoha.com) · [部署到 Vercel](#部署到-vercel) · [本地运行](#本地运行)

![中文工作台、分辨率选项和灵感画廊](docs/studio-zh-CN.jpg)

## 部署到 Vercel

**推荐使用密码保护。** 点击下方按钮创建自己的副本，在 Vercel 填写两个变量。

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui&env=OPENAI_API_KEY,ACCESS_PASSWORD&envDescription=%E5%A1%AB%E5%86%99%20OpenAI%20%E9%A1%B9%E7%9B%AE%E5%AF%86%E9%92%A5%E5%92%8C%E7%8B%AC%E7%AB%8B%E5%AF%86%E7%A0%81%E3%80%82%E5%AF%86%E7%A0%81%E4%B8%BA%2012%20%E8%87%B3%20256%20%E4%B8%AA%E5%AD%97%E7%AC%A6%E3%80%82%E5%90%AB%E6%B1%89%E5%AD%97%E6%97%B6%EF%BC%8C%E6%B1%89%E5%AD%97%E3%80%81%E6%A0%87%E7%82%B9%E5%92%8C%E5%85%A8%E8%A7%92%E7%AC%A6%E5%8F%B7%E5%90%88%E8%AE%A1%E6%BB%A1%208%20%E4%B8%AA%E4%B9%9F%E5%8F%AF%E3%80%82&envLink=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui%2Fblob%2Fmain%2FREADME.zh-CN.md%23%E7%8E%AF%E5%A2%83%E5%8F%98%E9%87%8F)

1. 在 OpenAI 创建[专用项目密钥](https://platform.openai.com/api-keys)，授予图片生成和编辑权限。先确认[所属组织和可用额度](https://platform.openai.com/settings/organization/billing/credit-grants)。
2. 将密钥填入 `OPENAI_API_KEY`，另外给 `ACCESS_PASSWORD` 设置独立且难猜的密码。密码至少 12 个字符。含有汉字时，汉字、标点和全角符号合计达到 8 个即可。总长度不超过 256 个字符。请勿将两者写入代码、Git 或 `VITE_*` 变量。
3. 部署完成后打开自己的站点，用密码登录。在「设置 → 检测连接」可以检查模型列表。这一步需要读取模型的权限，不会生成图片，也不能确认实际生图权限或余额。
4. 建议先选 1024 × 1024、低画质、1 张，完成后到 [Usage](https://platform.openai.com/usage) 核对项目用量。

<details>
<summary>免登录部署，允许所有访客使用</summary>

**任何能打开此站点的人都可以消耗你的 OpenAI 额度。** 建议使用独立项目，监控账单并设置平台级限流。浏览器预算和单个函数实例的频率限制都无法保证全站总支出上限。

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui&env=OPENAI_API_KEY,ALLOW_PUBLIC_ACCESS&envDescription=%E5%85%AC%E5%BC%80%E9%83%A8%E7%BD%B2%E4%BC%9A%E6%B6%88%E8%80%97%E4%BD%A0%E7%9A%84%E9%A2%9D%E5%BA%A6%E3%80%82%E5%A1%AB%E5%85%A5%20OpenAI%20%E9%A1%B9%E7%9B%AE%E5%AF%86%E9%92%A5%EF%BC%8C%E5%B9%B6%E5%B0%86%20ALLOW_PUBLIC_ACCESS%20%E8%AE%BE%E4%B8%BA%20true%E3%80%82&envLink=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui%2Fblob%2Fmain%2FREADME.zh-CN.md%23%E7%8E%AF%E5%A2%83%E5%8F%98%E9%87%8F)

填写自己的项目密钥，并在 `ALLOW_PUBLIC_ACCESS` 中明确输入 `true`。不要同时配置密码或 GitHub 凭据。公开模式每次图片请求限一张、标准审核和本地输入，禁用远程引用、状态续编、自选 SVG 编写模型、临时文件上传和模型列表查询。重复请求仍会产生费用。

</details>

## 使用工作台

- **普通模式** 可以设置提示词、参考图、比例、分辨率、画质和格式。「4K 横版」为 3840 × 2160，「4K 竖版」为 2160 × 3840。选好比例后点「最高」可选择该比例的最大尺寸，正方形最高 2880 × 2880。
- **高级模式** 支持遮罩重绘、局部合成、多轮续编、对话创作、提示词模板、批量队列、参数对比和费用估算。队列逐项提交普通 API 请求，按标准价格计费。功能开放情况取决于项目权限。
- **界面语言** 首次打开默认英文。在登录页点击地球图标，或进入「Settings → Interface language」，可选英语、简体中文、繁体中文、日语和西班牙语。当前域名下的浏览器会记住选择，切换时保留输入内容和正在执行的任务。
- **作品库** 默认将新作品保存到本机。在「高级 → 作品库 → 存储与备份」可启用加密、导出和恢复。跨域名或设备迁移时，请先在原站点导出。备份文件未加密，需要妥善保管。作品库口令和网站登录密码应分开设置。

## 环境变量

在 Vercel 项目「Settings → Environment Variables」配置。建议把密码、API Key 和客户端密钥的类型设为 [Secret](https://vercel.com/docs/environment-variables/sensitive-environment-variables)，只用于 Production。Secret 保存后无法回看，请先在密码管理器中保存密码。**变更后重新部署才会生效。** 切换访问模式或轮换密钥时，也请检查旧部署的访问权限。

| 变量 | 用途 |
| --- | --- |
| `OPENAI_API_KEY` | 生成图片必填，仅由服务端使用。 |
| `ACCESS_PASSWORD` | 设置网站访问密码。使用独立随机密码，不可与 API Key 相同。 |
| `ALLOW_PUBLIC_ACCESS` | 仅当值为 `true` 且未配置密码和 GitHub 凭据时允许公开访问。缺少访问配置或配置冲突时会关闭访问。 |
| `SITE_ORIGIN` | GitHub 认证的正式 HTTPS 域名，例如 `https://studio.example.com`。 |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`GITHUB_USER_ID` | GitHub 登录所需。用户 ID 须填获准账号的数字编号。 |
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

## 请求与隐私

```text
浏览器 → /api/auth   → 校验密码或通过 GitHub 授权
浏览器 → /api/studio → OpenAI Images、Responses 或 Uploads API
```

浏览器请求同一域名的接口。Vercel 函数逐次检查登录状态、操作类型和参数，在服务端添加密钥。OpenAI 收到的网络连接来自站点服务器。提示词、参考图和生成结果会经过部署服务。应用不创建服务器作品库，也不主动记录请求正文。托管平台和上游服务各自的数据政策仍然适用。参见 [OpenAI 密钥安全指南](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)。

- 私人站点使用有效期 12 小时的签名 HttpOnly Cookie，可设置空闲自动退出。退出时会清除当前浏览器的会话，并通知同一域名下的其他标签页。持有访问密码的人都可以使用站点额度。
- 图片结果和预览通过函数流式返回。输入接近 [Vercel 请求大小限制](https://vercel.com/docs/functions/limitations) 时，私人站点会先征求同意，再通过 [OpenAI Uploads](https://developers.openai.com/api/reference/resources/uploads/methods/create) 分片上传原图。这需要文件权限。应用将临时文件设为一小时到期，使用后请求删除。也可以取消并在本机缩小图片。超大的文字和编辑状态仍需缩减到单次请求可以容纳的大小。
- 偏好、草稿、用量记录保存在本浏览器。作品库加密覆盖本机作品和手动暂存的任务，不覆盖导出的文件、草稿或偏好。旧版浏览器密钥不会被读取或迁移，可在原域名点「移除旧密钥」。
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

打开 Vite 显示的本机地址。开发和预览服务器会在本机运行与生产环境相同的 API 处理程序，仅供本机访问。单独发布 `dist/` 静态目录将缺少服务端接口。

```sh
npm test
npm run build
npm run preview
```

`npm run check` 会运行单元测试、生产构建和 Chrome 浏览器测试。浏览器测试需要安装 Chrome，上游 API 均使用模拟响应，无需真实密钥。Vercel 部署时执行单元测试和构建。更多操作见 [API 指南](docs/api.md)和[普通与高级模式指南](docs/workflows.md)。
