# gpt-image-webui

**English** · [简体中文](README.zh-CN.md)

A self-hosted studio for GPT Image 2.6. Generate 4K images, edit with references and masks, and keep an encrypted gallery in your browser. Run it on Vercel with your own OpenAI project. No database or separate auth service required.

[Open the maintainer’s private instance](https://gpt-image.ailoha.com) · [Deploy your own](#deploy-on-vercel) · [Local development](#local-development)

![The studio in English with a prompt, resolution presets and the inspiration gallery](docs/studio-en.jpg)

## Deploy on Vercel

**Password protection is recommended.** This button creates your own copy and asks for two values.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui&env=OPENAI_API_KEY,ACCESS_PASSWORD&envDescription=Use%20a%20separate%20password%20of%2012%E2%80%93256%20characters.%20With%20Han%20characters%2C%208%20Han%20characters%2C%20punctuation%20marks%20and%20fullwidth%20symbols%20combined%20also%20qualify.&envLink=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui%2Fblob%2Fmain%2FREADME.md%23environment-variables)

1. Create a dedicated [OpenAI project key](https://platform.openai.com/api-keys) with image generation and editing access. Check the [organization and available credits](https://platform.openai.com/settings/organization/billing/credit-grants).
2. Enter it as `OPENAI_API_KEY` in Vercel. Set `ACCESS_PASSWORD` to a separate, hard-to-guess password. Use at least 12 characters. If the password contains at least one Han character, a combined total of 8 Han characters, punctuation marks and fullwidth symbols also qualifies. The maximum is 256 characters. Keep both out of Git, browser code and `VITE_*` variables.
3. Deploy, open the new site and sign in. Under **Settings → Test connection**, you can check the model list without generating an image. This optional check requires model read access and cannot verify billing or image permissions.
4. Start with one low-quality 1024 × 1024 image. Review [project usage](https://platform.openai.com/usage) after your first request.

<details>
<summary>Deploy a public instance without sign-in</summary>

**Anyone who can reach this deployment can spend your OpenAI credits.** Use a separate project, monitor costs and apply platform rate limits. The browser budget and the app’s per-instance limits cannot enforce a shared spending cap.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui&env=OPENAI_API_KEY,ALLOW_PUBLIC_ACCESS&envDescription=Enter%20a%20project%20API%20key%20and%20set%20ALLOW_PUBLIC_ACCESS%20to%20true.%20All%20visitors%20can%20spend%20your%20credits.&envLink=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui%2Fblob%2Fmain%2FREADME.md%23environment-variables)

Enter your project key and type `true` for `ALLOW_PUBLIC_ACCESS`. Leave password and GitHub credentials unset. Public mode limits each image request to one output, standard moderation and local inputs. It disables remote references, resumable edit sessions, custom SVG authoring models, temporary uploads and model listing. Repeated requests still cost money.

</details>

## Use the studio

- **Basic** covers prompts, references, aspect ratio, resolution, quality and format. Select **4K landscape** for 3840 × 2160 or **4K portrait** for 2160 × 3840. **Max** keeps the selected ratio. A square goes up to 2880 × 2880.
- **Advanced** adds masks, local compositing, multi-turn edits, chat, reusable prompt templates, queue controls, parameter comparisons and spending estimates. Queued jobs use individual API calls at standard rates. Project permissions determine which features are available.
- **Language** defaults to English. Use the globe on the sign-in page or **Settings → Interface language** to choose English, 简体中文, 繁體中文, 日本語 or Español. The selection stays in this browser on this domain. Switching languages leaves your prompt and active jobs intact.
- **Gallery** stores new work locally by default. In Advanced mode, **Gallery → Storage & backup** lets you encrypt it or transfer a backup between devices or domains. Backups are unencrypted. Protect them and keep the gallery passphrase separate from the sign-in password.

## Environment variables

Use **Vercel → Project → Settings → Environment Variables**. Use [Secret](https://vercel.com/docs/environment-variables/sensitive-environment-variables) for passwords, API keys and client secrets. Save your password in a password manager first. Set real credentials for Production only. **Redeploy after changing variables.** Review old deployment URLs if changing access modes or rotating secrets.

| Variable | Purpose |
| --- | --- |
| `OPENAI_API_KEY` | Required for generation. Used only by the server. |
| `ACCESS_PASSWORD` | Enables password sign-in. Use a random password, distinct from the API key. |
| `ALLOW_PUBLIC_ACCESS` | Public access requires exactly `true` and no password or GitHub credentials. An absent or conflicting access configuration locks the site. |
| `SITE_ORIGIN` | For GitHub sign-in, the canonical HTTPS origin, e.g. `https://studio.example.com`. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_USER_ID` | For GitHub sign-in. The allowed user ID is numeric. |
| `OPENAI_ORG_ID`, `OPENAI_PROJECT_ID` | Optional routing headers for projects that require them. |
| `OPENAI_TEXT_MODELS` | Optional comma-separated allowlist for prompt assistance and chat. Defaults to `gpt-5.4-mini,gpt-5.4`. Requires Responses API access. |
| `SESSION_SECRET`, `SESSION_VERSION` | Optional additional signing secret and session version. Change the version and redeploy to invalidate old cookies on the new deployment. |

### If a sign-in option is missing

Each login method is checked independently. If a password is invalid, a configured GitHub login still works. With no valid login the private site stays locked. Public access always conflicts with sign-in credentials, including invalid ones.

Use a single line for `ACCESS_PASSWORD`. Each Unicode code point counts once, including supplementary Han characters. Fullwidth and halfwidth punctuation must match exactly. Outer whitespace does not count toward the minimum, but the exact password must match, including spaces. Avoid leading and trailing spaces. Save it in Production and redeploy.

### GitHub sign-in

1. Deploy first to get a stable HTTPS address. Register a [GitHub OAuth app](https://github.com/settings/applications/new) or a GitHub App with user authorization. No repository permissions are needed.
2. Set the homepage to your origin. Set the callback URL to **`https://studio.example.com/api/auth?op=callback`**, replacing the example domain. Keep the query string.
3. Set `SITE_ORIGIN` and all three `GITHUB_*` values above. Get the account’s numeric `id` from `https://api.github.com/users/YOUR_USERNAME`. Only that ID can enter via GitHub. Other GitHub accounts are denied.
4. Keep `ACCESS_PASSWORD` for a second sign-in method or remove it for GitHub-only access. Remove `ALLOW_PUBLIC_ACCESS` and redeploy. GitHub sign-in always returns to the canonical domain.

## Request path and privacy

```text
Browser → /api/auth   → password check or GitHub sign-in
Browser → /api/studio → OpenAI Images, Responses or Uploads API
```

The browser calls the same origin. Vercel Functions authenticate each request, check supported operations and parameters, and add the server key. OpenAI receives the server’s outbound connection. Requests, prompts, reference images and results pass through the deployment. The app does not create a server-side gallery or intentionally log request bodies. Hosting and provider policies still apply. Follow [OpenAI key safety guidance](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety).

- Private sessions use signed, HttpOnly cookies for 12 hours. Signing out clears this browser’s cookie and closes the workspace across tabs. Idle sign-out is optional. Shared passwords grant the same access to everyone who knows them.
- Image results and live previews stream through the function. For inputs approaching the [Vercel request limit](https://vercel.com/docs/functions/limitations), private sites ask before sending the original in parts via [OpenAI Uploads](https://developers.openai.com/api/reference/resources/uploads/methods/create). This needs file permissions. The app requests deletion after use and sets one-hour file expiry. To avoid temporary uploads, resize references locally. Large text or edit states must still fit a single request.
- Drafts, usage and preferences are local. The gallery passphrase protects saved gallery data and parked jobs. It does not encrypt exports, drafts or browser settings. The old version’s browser keys are never imported. Use **Remove old key** on the original domain if needed.
- Stopping a job cannot guarantee cancellation upstream. Verify charges before retrying. Hosting limits and API availability vary. Restrict deployment access and collection of personal data to your needs.

## Local development

Use Node.js 24 and npm. Copy the example configuration and fill in your own key and password in `.env.local`.

```sh
git clone https://github.com/ailoha/gpt-image-webui.git
cd gpt-image-webui
npm ci
cp .env.example .env.local
npm run dev
```

Open the loopback URL printed by Vite. The development and preview servers run the same API handlers locally. Keep them on localhost. A static copy of `dist/` alone lacks the API functions.

```sh
npm test
npm run build
npm run preview
```

`npm run check` runs the unit tests, production build and Chrome browser suites with simulated providers. It requires Chrome but no API key. Vercel runs the unit tests and build. See the [API guide](docs/api.md) and [workflow guide](docs/workflows.md) in Chinese for parameter examples and editing workflows.
