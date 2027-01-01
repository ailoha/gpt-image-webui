# gpt-image-webui

**English** · [简体中文](README.zh-CN.md)

A self-hosted studio for GPT Image 2.6. Generate 4K images, edit with references and masks, and keep an encrypted gallery in your browser. Run it on Vercel with your own OpenAI project. No database or separate auth service required.

[Try the live studio](https://gpt-image-demo.ailoha.com) · [Deploy your own](#deploy-on-vercel) · [Local development](#local-development)

The public example runs the same app without an API key. Browse the gallery, try prompt tools and adjust settings without signing in. Generation, editing, chat and the AI assistant are disabled.

![The studio in English with a prompt, resolution presets and the inspiration gallery](docs/studio-en.jpg)

## Deploy on Vercel

Both buttons start with the lightweight version. [Enable background generation](#enable-background-generation) to leave the page while a job runs. [Save to your phone](#save-to-your-phone) works in both versions.

**Password protection is recommended.** This button creates your own copy and asks for two values.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui&env=OPENAI_API_KEY,ACCESS_PASSWORD&envDescription=Use%20a%20separate%20password%20of%2012%E2%80%93256%20characters.%20With%20Han%20characters%2C%208%20Han%20characters%2C%20punctuation%20marks%20and%20fullwidth%20symbols%20combined%20also%20qualify.&envLink=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui%2Fblob%2Fmain%2FREADME.md%23environment-variables)

1. Create a dedicated [OpenAI project key](https://platform.openai.com/api-keys) with image generation and editing access. Check the [organization and available credits](https://platform.openai.com/settings/organization/billing/credit-grants).
2. Enter it as `OPENAI_API_KEY` in Vercel. Set `ACCESS_PASSWORD` to a separate, hard-to-guess password. Use at least 12 characters. If the password contains at least one Han character, a combined total of 8 Han characters, punctuation marks and fullwidth symbols also qualifies. The maximum is 256 characters. Keep both out of Git, browser code and `VITE_*` variables.
3. Deploy, open the new site and sign in. Under **Settings → Test connection**, you can check the model list without generating an image. This optional check requires model read access and cannot verify billing or image permissions.
4. Start with one low-quality 1024 × 1024 image. Review [project usage](https://platform.openai.com/usage) after your first request.

<details>
<summary>Deploy a public instance without sign-in</summary>

For browsing only, import this repository into a separate Vercel project using the repository root. Set only `ALLOW_PUBLIC_ACCESS=true` in Production and redeploy. Leave `OPENAI_API_KEY`, `ACCESS_PASSWORD` and GitHub credentials unset. A placeholder key can cause prompts and images to be sent to OpenAI before authentication fails.

**The public deploy button below enables generation with your key. Anyone who can reach the site can spend your OpenAI credits.** Use a separate project, monitor costs and apply platform rate limits. The browser budget and the app’s per-instance limits cannot enforce a shared spending cap.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui&env=OPENAI_API_KEY,ALLOW_PUBLIC_ACCESS&envDescription=Enter%20a%20project%20API%20key%20and%20set%20ALLOW_PUBLIC_ACCESS%20to%20true.%20All%20visitors%20can%20spend%20your%20credits.&envLink=https%3A%2F%2Fgithub.com%2Failoha%2Fgpt-image-webui%2Fblob%2Fmain%2FREADME.md%23environment-variables)

Enter your project key and type `true` for `ALLOW_PUBLIC_ACCESS`. Leave password and GitHub credentials unset. Public mode limits each image request to one output, standard moderation and local inputs. It disables remote references, resumable edit sessions, custom SVG authoring models, temporary uploads and model listing. Repeated requests still cost money.

</details>

## Choose a deployment

| | Lightweight | Background generation |
| --- | --- | --- |
| Setup | Use either deploy button above | Deploy first, then connect private storage and enable the worker |
| Extra services | None | Vercel Queues and a private Vercel Blob store |
| Leaving the page | Keep it open during generation | Leave after the site confirms acceptance |
| Live previews | Available for supported single images | Final images only |
| Gallery | Local, with optional encryption | Same gallery, with automatic retrieval |

### Enable background generation

1. In your Vercel project, open **Storage**, create a **private** [Blob store](https://vercel.com/docs/vercel-blob/private-storage) and connect it to **Production**. Prefer the same region as your functions. Let Vercel provision `BLOB_READ_WRITE_TOKEN` or `BLOB_STORE_ID` with OIDC. Keep them server-side. Use separate storage for any preview that needs background jobs.
2. Add `BACKGROUND_JOBS=true` in **Production**, then redeploy. The [queue trigger](https://vercel.com/docs/queues/quickstart) in `vercel.json` invokes `api/worker.js`. No separate database, cron job or long-running process is required. Check [Queues usage](https://vercel.com/docs/queues/pricing), [Blob usage](https://vercel.com/docs/vercel-blob/usage-and-pricing) and function limits on your plan.
3. Sign in and open **Settings**. **Background generation** defaults to on when both settings are present. Turn it off in this browser for live previews. Without the flag or storage credentials, the app uses lightweight mode. Collect pending results before disconnecting the store, changing domains or rotating server secrets.

### Leave and return

- Wait for **Job accepted** before closing the tab, switching apps or locking your phone. Uploads and jobs still waiting in the browser need the page. In a batch, wait until every job is accepted or finished. **Keep screen awake during generation** is optional and off by default. Your device can decline it.
- Return to **the same site in the same browser profile within 24 hours of submission**. Sign in again if needed, then unlock an encrypted gallery. The browser checks the original job and saves completed images locally by default. Clearing site data, closing a private browsing session or using a different browser can lose the recovery ticket.
- A job ID, private browser ticket, queue deduplication and a [conditional write](https://vercel.com/docs/vercel-blob#conditional-writes) protect against repeated deliveries. A refresh checks status. A lost provider response or a worker timeout can still mean a charge without a usable image. The worker never automatically repeats that paid call. **Stop waiting** stops local polling. Use **Check existing job** or return later. Manually generating again is a new chargeable request.
- Background generation covers image creation, edits and image chat. Prompt assistance stays in the foreground. Browser batches still use ordinary API calls at standard prices. The worker has a 300-second execution limit and reserves time to save the result.

### Save to your phone

On a touch device, open the result, viewer or gallery and choose **Save to Photos**. On iPhone, tap **Open share sheet → Save Image**. On Android, choose a compatible photo app. You can also touch and hold the full-size image if your browser offers a save action. The [system share sheet](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share) requires HTTPS and a user action. Available destinations depend on the device. A website cannot silently add files to your photo library.

PNG, JPEG and GIF are shared as files. WebP and the sanitized SVG preview use a PNG copy for compatibility. **Download original** keeps the normal download format. Saving in the browser gallery is separate from saving to Photos.

## Use the studio

- **Basic** covers prompts, references, aspect ratio, resolution, quality and format. Select **4K landscape** for 3840 × 2160 or **4K portrait** for 2160 × 3840. **Max** keeps the selected ratio. A square goes up to 2880 × 2880.
- **Advanced** adds masks, local compositing, multi-turn edits, chat, reusable prompt templates, queue controls, parameter comparisons and spending estimates. Queued jobs use individual API calls at standard rates. Project permissions determine which features are available.
- **Language** defaults to English. Use the globe on the sign-in page or **Settings → Interface language** to choose English, 简体中文, 繁體中文, 日本語 or Español. The selection stays in this browser on this domain. Switching languages leaves your prompt and active jobs intact.
- **Gallery** stores new work locally by default. In Advanced mode, **Gallery → Storage & backup** lets you encrypt it or transfer a backup between devices or domains. Backups are unencrypted. Protect them and keep the gallery passphrase separate from the sign-in password.

## Environment variables

Use **Vercel → Project → Settings → Environment Variables**. Use [Secret](https://vercel.com/docs/environment-variables/sensitive-environment-variables) for passwords, API keys and client secrets. Save your password in a password manager first. Set real credentials for Production only. **Redeploy after changing variables.** Review old deployment URLs if changing access modes or rotating secrets.

| Variable | Purpose |
| --- | --- |
| `OPENAI_API_KEY` | Server only. Leave unset for browsing. Required for image generation, editing, chat and the AI assistant. |
| `ACCESS_PASSWORD` | Enables password sign-in. Use a random password, distinct from the API key. |
| `ALLOW_PUBLIC_ACCESS` | Public access requires exactly `true` and no password or GitHub credentials. An absent or conflicting access configuration locks the site. |
| `SITE_ORIGIN` | For GitHub sign-in, the canonical HTTPS origin, e.g. `https://studio.example.com`. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_USER_ID` | For GitHub sign-in. The allowed user ID is numeric. |
| `BACKGROUND_JOBS` | Optional. Set to `true` with private Blob storage for background generation. |
| `ANALYTICS_ENABLED` | Optional. Set to `true` for [owner analytics](#site-activity-and-usage) with GitHub sign-in and private Blob storage. |
| `BLOB_READ_WRITE_TOKEN` or `BLOB_STORE_ID` | Provided by the connected private store. The store ID uses Vercel OIDC. Never use a `VITE_` prefix. |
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

## Site activity and usage

Analytics are off by default. On a private site, configure [GitHub sign-in](#github-sign-in), connect a **private** Vercel Blob store to Production, set `ANALYTICS_ENABLED=true` and redeploy. You can reuse the store for background jobs or leave background generation off. The app uses no external analytics service.

Open **Settings → Site activity & usage** or visit `/analytics` on your canonical domain. Only the configured GitHub account can read the report. Password users can still use the studio. Public deployments and local Vite sessions do not record activity.

- Choose today, the last 7 days or the last 30 days in your local time. Openings and reloads of the home page count as views, including the sign-in screen. The report groups signed-in activity by session. Signing in again creates a new session.
- AI requests include foreground and background generation, edits, chat and prompt assistance. Previews, polling, downloads and repeated job deliveries add no requests. Returned images count final outputs from the provider. The report sums available token counts and estimates only the image model’s cost. Check [OpenAI Usage](https://platform.openai.com/usage) for billing. Timeouts, storage failures and missing usage may leave gaps.
- The private log shows the latest 1,000 events within 30 days. It records time, sign-in method and outcome, session tag, browser and device category, full IP address, approximate country, region and city, operation, requested model and size, result and usage. It excludes raw user agents, credentials, prompts and images. Enable it only after informing your users. Recording uses [Blob operations](https://vercel.com/docs/vercel-blob/usage-and-pricing).
- The device and activity lists show the approximate country, state or province, and city from [Vercel’s IP headers](https://vercel.com/docs/headers/request-headers#x-vercel-ip-country-region) when available. The location can be a VPN, relay or mobile network exit. The app uses [local place names](server/places/README.md), makes no external IP lookup and does not request device location. Older events keep the detail recorded at the time.
- New events retain the full IPv4 or IPv6 address [reported by Vercel](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for). Older events ending in `*` or `/48` contain only a subnet. The missing address bits cannot be recovered.
- Remove the switch and redeploy to stop recording. The app filters expired entries on read and prunes them on write. An inactive log has a [30-day Blob TTL](https://vercel.com/docs/vercel-blob/using-blob-sdk) from its last write. Physical deletion may lag. The separate **Usage & budget** panel is local to the browser. Clearing local records leaves the site report unchanged.

## Request path and privacy

```text
Browser → /api/auth   → password check or GitHub sign-in
Owner   → /api/analytics → private activity log (optional)
Browser → /api/studio → OpenAI Images, Responses, Files or Uploads API
Browser → /api/jobs   → private Blob + Vercel Queues → worker → OpenAI
Browser ← /api/jobs   ← private result, then a local save and cleanup acknowledgement
```

The browser calls the same origin. Vercel Functions authenticate each request, check supported operations and parameters, and add the server key. OpenAI receives the server’s outbound connection. Requests, prompts, reference images and results pass through the deployment. The app does not create a server-side gallery or intentionally log request bodies. Hosting and provider policies still apply. Follow [OpenAI key safety guidance](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety).

- Private sessions use signed, HttpOnly cookies for 12 hours. Signing out clears this browser’s cookie and closes the workspace across tabs. Idle sign-out is optional. Shared passwords grant the same access to everyone who knows them.
- Background mode temporarily stores the validated request in private Blob storage. Claiming a job replaces the input with a status record. Queue messages contain routing and verification data only. Private sites require a valid login plus the browser’s random recovery ticket to fetch a result. No public image URL is created.
- After the original files commit to IndexedDB, the site acknowledges the save and requests deletion. With saving off, a locked gallery or insufficient local space, uncollected results remain available for up to 24 hours from submission. Deleting a temporary image removes it from recovery. Deleting the whole batch requests early cleanup. The app enforces expiry and schedules cleanup. Physical deletion may lag. [Blob TTL](https://vercel.com/docs/vercel-blob/using-blob-sdk) provides a second cleanup path. Small deduplication receipts can persist briefly after image deletion. OpenAI’s own retention and explicit stored edits are separate.
- The browser keeps a temporary recovery record with the job settings, the prompt if local saving is enabled, and any reference data needed for strict local mask composition. Gallery encryption covers these records. They are excluded from exports.
- Foreground results and live previews stream through the function. Local images that fit in one request go directly through the site. If the combined input approaches the [Vercel request limit](https://vercel.com/docs/functions/limitations), private sites ask for permission to transfer the originals in parts. You can cancel and resize locally instead. Large text and edit states still need to fit in a single request.
- **Private sites with background jobs enabled** use the site's existing private Blob store for up to 150 MB of local images per request, even when you turn off background generation in your browser. The server checks session-bound receipts and sends the originals in their selected order to the edit or vision endpoint. This path needs no OpenAI Files or Uploads permissions. Temporary parts are removed after use, with a [one-day Blob TTL](https://vercel.com/docs/vercel-blob/using-blob-sdk) as a fallback. Physical deletion may take longer.
- **Lightweight private sites and larger sets** use [OpenAI Files](https://developers.openai.com/api/reference/resources/files/methods/create) for individual images up to 3.5 MB and [Uploads](https://developers.openai.com/api/reference/resources/uploads/methods/create) for larger files. This path requires project file permissions. The app requests deletion after use and sets a one-hour file expiry.
- Drafts, personal budget records and preferences are local. The gallery passphrase protects saved gallery data and parked jobs. It does not encrypt exports, drafts or browser settings. The old version’s browser keys are never imported. Use **Remove old key** on the original domain if needed.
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

Open the loopback URL printed by Vite. Vite development and local preview use the lightweight handlers. Test managed queues on Vercel or run the simulated recovery suite with `npm run test:recovery`. Keep them on localhost. A static copy of `dist/` alone lacks the API functions.

```sh
npm test
npm run build
npm run preview
```

`npm run check` runs the unit tests, production build and Chrome browser suites with simulated providers. It requires Chrome but no API key. Vercel runs the unit tests and build. See the [API guide](docs/api.md) and [workflow guide](docs/workflows.md) in Chinese for parameter examples and editing workflows.
