# AGENTS.md

## What this app is

A monitoring and companion app for charities. It watches the social media mentions and
emails that reach a charity, flags potentially threatening or harassing content, alerts
the charity, and recommends concrete actions they can take to protect themselves and the
people they support.

The domain guidance lives in `Resources.md`: PEN America's Online Harassment Field Manual
(threat assessment and glossary), the Online Violence Response Hub, the IPI newsroom
protocol, Digital First Aid's logging guide, and a set of classification questions
(state affiliation, explicit named threats, personal details/doxxing, indicia of
irrationality, course of conduct, known harasser with history of violence, escalation to
the victim's network, account compromise, escalation in frequency/violence/volume,
non-consensual intimate images, reputational harm). Build classification and recommended
actions around these questions — do not invent a parallel framework.

The starter page (`src/routes/+page.svelte` + `+page.server.ts`, a "plain English"
rewriter) is a placeholder: replace it with the real app.

## Stack and runtime

- SvelteKit 3 + Svelte 5 (runes mode is on for all non-`node_modules` files, see
  `vite.config.ts`) + TypeScript (strict), built with Vite 8.
- Deployed to Cloudflare Workers via `@sveltejs/adapter-cloudflare`; every push to `main`
  deploys (`.github/workflows/deploy.yml`). Live at `https://<repo-name>.poteris.dev`.
- Node >= 22.12, pnpm (`packageManager: pnpm@10.28.0`). Run `pnpm install` first.
- LLM calls go through OpenRouter's OpenAI-compatible API via `src/lib/server/llm.ts`
  (`complete(messages)`). Pick a model with `OPENROUTER_MODEL` (default
  `openrouter/auto`). The shared hack-day key stops working 72 hours after the event
  starts, and is for the running app only — never for coding agents.

## Commands

```sh
pnpm install
pnpm dev        # http://localhost:5173
pnpm preview    # build + wrangler dev, same runtime as Cloudflare, http://localhost:8787
pnpm check      # svelte-check
pnpm format     # prettier --write .
pnpm build
```

Local `DB` (D1/SQLite) and `BUCKET` (R2) run through Wrangler in `.wrangler/`, so local
work never touches live data. Email locally goes to Mailpit (`npx mailpit`, read at
`http://localhost:8025`) via `SMTP_URL` in `.env.development`.

## Repo layout

| Path                           | What                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------- |
| `src/routes/`                  | Pages: add a folder with a `+page.svelte`; server logic in `+page.server.ts` / `+page.ts`   |
| `src/lib/server/`              | Server-only code (never imported from the browser)                                          |
| `src/lib/`                     | Shared client/server code                                                                   |
| `src/env.ts`                   | Declares the env vars the app reads (`defineEnvVars`); none are static, all read at runtime |
| `wrangler.jsonc`               | Worker config, bindings, plain (non-secret) `vars`, at most 3 cron triggers                 |
| `.env.development`             | Committed laptop-safe settings                                                              |
| `.env.development.local`       | Your local secrets — git-ignored, never commit                                              |
| `.github/workflows/deploy.yml` | Build + deploy on push to `main`                                                            |
| `Resources.md`                 | Harassment-assessment resources and classification questions                                |

## Secrets and security (hard rules)

- **This repository is public. Never commit a secret, and never paste one into a doc or
  chat.** Local secrets go only in `.env.development.local` (git-ignored; it wins over
  `.env.development` in both `pnpm dev` and `pnpm preview`).
- Live-app secrets are managed on the project's hack-day page (Environment section); they
  land on the Worker with no deploy and are read at runtime. The build never sees them.
- Read secrets in server code only — under `src/lib/server/` or `+page.server.ts` —
  imported from `$app/env/private`, so they never reach a browser.
- The LLM key is for the app's AI features at runtime only, not for coding agents.
- GitHub secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) are read by name only
  in the Deploy step of `.github/workflows/deploy.yml` and nowhere else.
- Because this app handles threatening content about real, vulnerable people: treat
  flagged content, reporter details and anything stored in `DB`/`BUCKET` as sensitive.
  Don't log message bodies or personal data; don't expose raw flagged content to anyone
  other than the charity user it concerns.

## Cloudflare bindings and limits

Keep the binding names; reach them via `event.platform.env`:

| Binding  | What                                                                                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB`     | D1 (SQLite) database — use for charities, monitored accounts/keywords, flagged items, alerts, recommended actions, audit log                                                |
| `BUCKET` | R2 bucket — use for stored evidence (screenshots, email attachments), access-controlled                                                                                     |
| `EMAIL`  | Send email from `<repo-name>@poteris.dev` only. Incoming mail to that address is delivered to the Worker's `email` handler — that is the ingestion path for monitored email |

- Keep `workers_dev` set to `false` in `wrangler.jsonc` (the deploy token can only touch
  this app's Worker; `true` makes deploys fail). Keep `preview_urls` false.
- At most **3** cron triggers in `wrangler.jsonc` (`"triggers": { "crons": [...] }`) — the
  deploy refuses more. Use them for polling/monitoring jobs (e.g. social-media checks).
- Do not bind the app to other teams' databases/buckets or send as another address: the
  hack day pauses deploys that do.
- Plain (non-secret) live settings go in `wrangler.jsonc` `"vars"`, changed by commit.

## Code style

- Prettier config in `.prettierrc`: tabs, single quotes, no trailing comma, print width
  100, `prettier-plugin-svelte`. Run `pnpm format` before committing.
- Svelte 5 runes (`$state`, `$props`, `$derived`), not legacy reactive statements.
- TypeScript strict. Server-only modules under `src/lib/server/`.
- Run `pnpm check` and `pnpm format` before opening a PR.

## Working together

- Everyone may push branches and open PRs; only full-access people can merge to `main`
  (a repo rule enforces it). Code on `main` deploys with the deploy token and live
  secrets, so read a PR before merging.
- Prefer small, focused PRs on a task branch.

## Licence

AGPL-3.0-or-later (`LICENSE`). Anything built here stays open: anyone, charities included,
can use it, and anyone running a changed version as a web app must share their changes.
