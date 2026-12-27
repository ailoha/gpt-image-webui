# gpt-image-webui

[打开网站](https://gpt-image-webui-ailoha.vercel.app) · [GitHub 仓库](https://github.com/ailoha/gpt-image-webui)

用 GPT Image 2.6 生成图片、标注参考图、反复编辑和管理本机作品。简体中文界面，支持浅色与深色、桌面和手机。

首次打开为**普通模式**，常用的模型、分辨率、画质和参考图在创作台直接可选。右上角切到**高级模式**可使用局部重绘、多轮续编、对话创作、批量队列、参数对比、用量与预算、多组密钥和作品库备份。

[普通与高级模式操作指南](docs/workflows.md) 包含常用操作、数据保存范围与计费提醒。

[使用与 API 研究指南](docs/api.md) 包含 Pro 赠送额度、两款模型的选择、实际请求、格式和尺寸限制、计费示例、数据去向与排错说明。

## 第一次使用

1. 在 [OpenAI API 平台](https://platform.openai.com/settings/organization/billing/credit-grants) 选择已领取赠送额度的组织，为个人项目创建[受限 Key](https://platform.openai.com/api-keys)，开放 Images 生成和编辑权限。模型列表的读取权限只用于可选的连接检测。对话创作和 AI 助手另需 Responses 及主模型权限。
2. 在网站右上角点击钥匙，手动输入 Key。默认仅在本页使用。如需保存，请设置独立解锁口令。可以随时锁定或清除。
3. 在灵感画廊选图并点击「使用提示词」，或从空白提示词开始。生成前检查张数、画质与输出费用。上传参考图后自动切到编辑，支持拖放、粘贴和首图标注。
4. 下载重要的图片。作品库默认在本机保存成图、提示词与参数，可关闭新作品的持久化，或用独立口令加密本机作品库。

## 选择分辨率

- 点击「4K 横版」或「4K 竖版」直接选用 3840 × 2160 或 2160 × 3840。两款 GPT Image 2.6 模型的生成和编辑都可选择。
- 也可以先选画面比例，再在「分辨率」里选具体像素尺寸。点「最高」可保持比例并用满该比例允许的尺寸，例如方图为 2880 × 2880。切换预设比例时保留档位。
- 画质与分辨率独立设置。分辨率下拉菜单还提供自动和自定义宽高。生成结果及作品详情会显示浏览器读取到的实际像素尺寸。GIF 和 SVG 的规则见[分辨率与格式说明](docs/api.md#分辨率选择)。

## 架构与边界

- React、TypeScript 和 Vite 构建的静态站点，无站点后端、追踪脚本或托管的共享密钥。Vercel 负责静态文件。浏览器必须能直接访问 `api.openai.com`。生产站点的 CSP 仅允许向该 API 建立脚本网络连接。
- API 调用会使用所填 Key 对应组织的额度，赠送额度用完可能继续扣除已购余额。站点不读取组织账单，也不会自动重试。停止等待后，服务端可能仍会计费。
- 建议仅在可信个人设备和可信部署上使用。Key 在解锁后对浏览器运行环境可见，不能防御恶意扩展和恶意站点更新。长期为多人提供服务时请采用后端托管密钥、用户认证与支出限制，参考 [OpenAI 密钥安全指导](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)。
- 仅在勾选保存后，使用 Web Crypto、独立随机盐、PBKDF2-SHA256 与 AES-256-GCM 加密密钥并写入 localStorage。创作参数和主题明文保存在 localStorage，作品库和手动暂存的任务使用 IndexedDB。保存参考图、编辑状态与加密作品库均可单独设置。导出的备份不加密。请勿在提示词等普通输入框填写 Key。数据按设备、浏览器和站点域名隔离。
- 画廊为预制的 AI 示例图，提示词可供改写。生成结果具有随机性，示例图未使用访问者的 API 额度。

## 运行与验证

使用 Node.js 24 和 npm。

```sh
git clone https://github.com/ailoha/gpt-image-webui.git
cd gpt-image-webui
npm ci
npm run dev
```

```sh
npm test
npm run build
npm run test:ui
```

单元测试用本地响应覆盖 API、计价与加密逻辑。浏览器测试需要本机安装 Chrome，使用临时浏览器配置和模拟响应，覆盖桌面与触屏尺寸、密钥操作、生成、编辑、下载、历史、错误和流式预览。另覆盖遮罩合成、历史迁移、加密与恢复、续编与对话、并发队列、预算及自动锁定。测试无需 API Key。可用 `npm run check` 连续完成上述三步。

部署时按 `vercel.json` 执行测试和生产构建，发布 `dist/`。不要在 Git、Vercel 或 `VITE_*` 环境变量中存放个人密钥。
