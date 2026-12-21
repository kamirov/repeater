# Repeater

Repeater is a browser-based dance practice studio. Dance styles, ordered moves, the active style, and the global move and combo practice periods are stored in Neon Postgres through authenticated Vercel Functions.

## Features

- Multiple dance styles with edit (name and optional description) and delete controls
- Expandable move editors for names, reference URLs, and notes
- Pointer, touch, and keyboard-accessible drag-and-drop ordering
- Weighted spoken prompts with no immediate repeats when alternatives exist, using a separate period for combo moves
- Shared-secret access for every production backend request
- Optimistic saves with focused loading, error, retry, and rollback states
- One-time import from the former browser-local data format
- Light, dark, and system themes
- Optional Discord error reporting for backend and frontend failures

## Environment

Requirements:

- Node.js 20.19 or newer
- pnpm 10
- A Neon Postgres database
- A modern browser with the Web Speech API for spoken practice

Copy `.env.example` to `.env.local` and set:

```ini
# Pooled connection used by Vercel Functions
DATABASE_URL=postgresql://...

# Direct connection used by Drizzle migrations
DATABASE_URL_UNPOOLED=postgresql://...

# Shared word or phrase required by deployed production requests
REPEATER_SECRET_WORD=...

# Optional: Discord webhook that receives error reports (see "Error reporting")
ERROR_REPORT_DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/ID/TOKEN
```

Never use committed or previously exposed credentials. Configure the same variables in Vercel for preview and production deployments.

## Local development

Install dependencies and apply the committed database migrations:

```bash
pnpm install
pnpm db:migrate
```

Start the Vite frontend and local Vercel Functions together:

```bash
pnpm dev
```

Vite mounts the same API handler as local middleware, so this single command serves both the frontend and `/api/*` routes without requiring `vercel dev`.

Localhost development bypasses the shared-secret gate, so `REPEATER_SECRET_WORD` is not required for `pnpm dev`. The Vercel API handler remains authenticated and requires the secret in preview and production deployments.

## Database changes

The Drizzle schema lives in `server/db/schema.ts`. After changing it, generate and inspect a version-controlled migration before applying it:

```bash
pnpm db:generate
pnpm db:migrate
```

Runtime requests use the pooled Neon URL; migrations prefer the unpooled URL. Commit the generated migration: production deployments apply it automatically (see below).

## Quality checks

```bash
pnpm test
pnpm test:coverage
pnpm lint
pnpm build
```

## Deploying to Vercel

The repository includes a Vite deployment configuration and root `api/` Vercel Functions. Add `DATABASE_URL` and `REPEATER_SECRET_WORD` to the Vercel project before deploying, and add `DATABASE_URL_UNPOOLED` to the Production environment so the build can apply migrations.

```bash
pnpm dlx vercel
pnpm dlx vercel --prod
```

### Database migrations on deploy

Vercel runs `pnpm build:vercel` (`scripts/vercel-build.mjs`) as the build command. For production deployments it runs `pnpm db:migrate` first and only then `pnpm build`, so pending migrations in `drizzle/` are applied before the new code goes live. If a migration fails, or no database URL is available to the build, the build fails and the previous deployment stays live. Preview and local builds skip migrations so unmerged branches never change the production schema.

Migrations are applied just before the new deployment is promoted, so the previous deployment briefly runs against the new schema. Additive changes (new tables, nullable or defaulted columns) are safe; split destructive changes such as dropping or renaming a column across two deployments.

### Deploy notifications (Discord)

`.github/workflows/deploy-notifications.yml` listens for the `deployment_status` events Vercel's GitHub integration emits and runs `scripts/notifyDeploy.mjs`. Only **Production** deployments are reported, and only their final outcome (there is no "started" message, because Vercel's start signals can arrive after the success or failure message):

- 🪐 **succeeded** goes to the deploy channel. The success message lists what shipped: commit headlines (PR titles for merge commits) since the previous successful production deployment.
- 💥 **failed** (Vercel `failure`/`error`, including failed migrations) goes to a separate failures channel.

Add two Discord webhook URLs as repository **variables** (**Settings → Secrets and variables → Actions → Variables**). Secrets with the same names are only an optional fallback if a variable isn't set:

- `DISCORD_DEPLOY_WEBHOOK_URL`: succeeded
- `DISCORD_FAILURE_WEBHOOK_URL`: failures

A missing webhook fails the workflow run loudly rather than silently dropping the notification. No Vercel plan features or extra tokens are needed; the workflow uses the built-in `GITHUB_TOKEN`.

## Error reporting (Discord)

Backend and frontend errors are packaged and posted to a Discord channel through an incoming webhook. Set `ERROR_REPORT_DISCORD_WEBHOOK_URL` (server-side only; add it in Vercel for the environments you want covered). If it is unset or is not a `discord.com` / `discordapp.com` `/api/webhooks/` URL, reporting is disabled with a single console warning and the app is unaffected. The browser never talks to Discord.

Each report is one webhook POST (multipart/form-data): a red **Error report** embed (incident id, source `repeater-ui` or `repeater-api`, kind, environment, build, route, error, failing request, and for browser errors the last six actions) plus the full diagnostics as an attached, pretty-printed `diagnostics-YYYY-MM-DDTHH-MM-SSZ.json`.

**Reported**

- Backend: every 5xx response and any error that escapes a handler, with the failing method and path. The report is sent after the response has been flushed (via Vercel's `waitUntil`), so it adds no latency.
- Frontend: uncaught errors, unhandled promise rejections, React render crashes (error boundary), and API calls that fail at the network level (which the server cannot see).

**Not reported:** aborted requests, request failures while offline, `ResizeObserver` loop noise, browser-extension errors, and HTTP error responses (already reported by the server).

**Browser breadcrumbs** (ring buffer of 200) record navigation, every API request (scrubbed URL, method, status, outcome, duration), tab visibility and focus, connectivity, and viewport size.

**Privacy.** Every string is scrubbed of JWTs, bearer tokens, `password` / `token` / `secret` / `api key` / `authorization` pairs, emails, connection-string credentials and Discord webhook URLs; every URL loses its query string and hash; sensitive object keys are redacted; database error parameters are dropped. Request and response bodies are never captured. The scrub runs in the browser and again on the server.

**Flood control.** Identical incidents (kind + name + message + route) are suppressed for 60 seconds, and distinct incidents are limited to 5/minute in the browser and 20/minute on the server. Duplicates do not use up the limit. These counters live in memory per serverless instance, so they are best-effort rather than global.

**Build metadata.** The git short SHA and environment (`prd` / `preview` / `dev`, from `VERCEL_ENV`) are injected at build time (`vite.config.ts`) and read from Vercel's environment on the server.

### `POST /api/error-report`

The browser forwards diagnostics here. **This endpoint is deliberately unauthenticated** (it does not require `X-Repeater-Secret`) so crashes on the access screen can be reported; the shared-secret check applies to every other route except secret-word validation. To keep that safe it accepts only schema-valid `repeater-ui` browser reports and enforces a 256KB body cap (`413`), strict validation (`400`, with the validation issues in the body), server-side re-scrubbing, a per-IP limit of 10 reports/minute (`429`), duplicate suppression (`202`), `503` when reporting is not configured, and `502` when Discord rejects the delivery. It uses its own minimal responses and its failures are never themselves reported, so it cannot recurse.

Tests clear `ERROR_REPORT_DISCORD_WEBHOOK_URL` in `vitest.setup.ts`, so they can never reach a real webhook.

## Browser storage

Canonical dance data is no longer stored in the browser. The browser retains only:

- `repeater:secret-word:v1` for the shared backend secret
- `repeater:theme` for the visual theme

If the backend is empty and valid `repeater:app-data:v1` data exists, Repeater offers to import it atomically. The old key is removed only after a successful import. Choosing **Start fresh** leaves it untouched.

## Legacy backend

`service-state/` contains the historical AWS/S3 state service. It remains excluded from the active frontend, Vercel build, and deployment.
