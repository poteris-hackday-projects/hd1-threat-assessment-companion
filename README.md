# Journalist Abuse Monitoring

Journalists run collectors on their own machines. The collectors send messages to a central JSON
API backed by the journal's Cloudflare D1 database. The proof of concept uses the hack day
[SvelteKit](https://svelte.dev/docs/kit) and [Cloudflare Workers](https://developers.cloudflare.com/workers/)
template. The example page is still available at `/`.

Every push to `main` deploys the Worker at `https://<this-repo-name>.poteris.dev`. The hack day app
shows the exact address on your project page. Keep `workers_dev` set to `false` in `wrangler.jsonc`
so deployment works with the scoped deploy token.

## Run the monitoring system locally

Use Node 22.12 or newer and pnpm 10.28.0. Apply the migrations to Wrangler's local database, then
start the Worker in preview mode. To classify messages locally, copy the project's OpenRouter key
into `.env.development.local` as described in [Settings and secrets](#settings-and-secrets).

```sh
pnpm install --frozen-lockfile
pnpm exec wrangler d1 migrations apply hd1-threat-assessment-companion --local
pnpm preview
```

Both collectors use `http://localhost:8787` by default. Set `API_BASE_URL` to the deployed Worker
origin when using the central database. The prototype API has no authentication.

### File collector

The file collector reads a JSON array or a `.jsonl` or `.ndjson` file with one message object per
line. It supplies the current UTC time when `time_collected` is omitted. Save the following to
`messages.json` and run `node collectors/file.mjs messages.json` in a separate terminal.

```json
[
	{
		"message_recipient": "journalist-1",
		"time_sent": "2026-12-04T12:00:00Z",
		"source_type": "email",
		"source_message_id": "sample-1",
		"message_text": "Synthetic message for a local test."
	}
]
```

Run the command again to verify that the API acknowledges the replay without creating another row.
If a run fails halfway through, replay the file after fixing the error.

### Facebook Page collector

The Facebook collector polls the Graph API for public posts that tag a Facebook Page managed by the
journalist. Use a Page access token requested by someone with the `CREATE_CONTENT`, `MANAGE`, or
`MODERATE` task on the Page. Meta lists `pages_read_user_content` and `pages_show_list` as required
permissions. The app may also need the Page Public Content Access feature.
[Meta Page Tagged endpoint](https://developers.facebook.com/docs/graph-api/reference/page/tagged)

Create an ignored `.env.facebook.local` file on the collector machine with the following settings.
Use the same `MESSAGE_RECIPIENT` when querying messages for this journalist.

```dotenv
FACEBOOK_PAGE_ID=your_numeric_page_id
FACEBOOK_PAGE_ACCESS_TOKEN=your_page_access_token
MESSAGE_RECIPIENT=journalist-1
API_BASE_URL=http://localhost:8787
```

```sh
node --env-file=.env.facebook.local collectors/facebook.mjs --once
```

Omit `--once` to keep polling. Set `FACEBOOK_POLL_INTERVAL_SECONDS` to change the 60-second polling
interval or `FACEBOOK_GRAPH_VERSION` to override the default `v26.0`. Each poll follows Graph API
pagination. The collector uses Facebook post IDs so the API can safely acknowledge replays after a
restart.

### Message API

`POST /api/messages` accepts a single JSON object. `message_recipient`, `time_sent`, and
`time_collected` are required. Timestamps must include a timezone and are stored as UTC with
millisecond precision. Optional fields are `source_type`, `source_message_id`, `source_url` (an
HTTP or HTTPS URL), and `message_text`.

The response is `{ "created": true, "message": { ... } }` with HTTP 201 for a new row, and
`{ "created": false, "message": { ... } }` with HTTP 200 for a replay. The Worker uses its
OpenRouter key to score the message body with Jev and select tags with GPT-4.1 Mini. Severity ranges
from 0 to 5. Nonspecific abuse scores 1. A death or rape threat scores 4, rising to 5 when it states
when the threat would be carried out. Address details, other personal information, and evidence of
effort or planning also raise the score.
[Jev model](https://openrouter.ai/typesafe/jev-1.14) · [GPT-4.1 Mini model](https://openrouter.ai/openai/gpt-4.1-mini)

`tags` is a comma-separated selection from Death threat, Rape threat, Physical threat, Threat timing,
Address, Names mentioned, Personal information, Surveillance, Repeated, Family or associates,
Sexual, Hate speech, and Insults. `classified_at` is the UTC completion time. A null value indicates
a pending classification, including when OpenRouter is temporarily unavailable. A classified
message can still have severity 1.

Use an upstream `source_message_id` whenever available. The database key combines the recipient,
source type, and upstream ID. Without an upstream ID, it uses a fingerprint of the recipient,
source type, sent time, text, and URL. Two records with identical fingerprint inputs share a key.
Replays return the first stored row and preserve its collection time.

`GET /api/messages` requires `message_recipient`, `from`, and `to`. The range covers sent times
inclusively. The response contains a `messages` array ordered by sent time and ID. Use
`sort=severity` to rank the highest severity first, with ties ordered by sent time and ID. `limit`
accepts 1–100 and defaults to 100. When the response includes a `next_cursor`, pass it as `cursor`
with the same recipient, date range, and sort to get the next page.

```sh
curl --get 'http://localhost:8787/api/messages' \
  --data-urlencode 'message_recipient=journalist-1' \
  --data-urlencode 'from=2026-12-04T00:00:00Z' \
  --data-urlencode 'to=2026-12-04T23:59:59.999Z' \
  --data-urlencode 'sort=severity'
```

The example below shows a `city-of-sanctuary-demo` message awaiting classification. The original
send time was unavailable, so this record uses the report's publication date.

```json
{
	"messages": [
		{
			"id": "33c9cbae49fd12c064ec4347b01851b2d89e7b0413d934e9e0944f0935822a07",
			"message_recipient": "city-of-sanctuary-demo",
			"time_collected": "2026-12-04T14:56:34.061Z",
			"time_sent": "2026-09-23T00:00:00.000Z",
			"source_type": "facebook-reported",
			"source_url": "https://northeastbylines.co.uk/news/politics/newcastle-council-leader-calls-for-end-to-social-media-abuse/",
			"source_message_id": "bylines-2026-09-23-facebook-01",
			"message_text": "off back to Ireland",
			"severity": 1,
			"tags": "",
			"classified_at": null
		}
	]
}
```

### Classify existing messages

`POST /api/messages/backfill` uses the Worker's OpenRouter key to classify up to five existing
severity-1 rows that are still pending. The response includes `attempted`, `classified`, `failed`,
and `remaining` counts. Repeat until `remaining` reaches zero. If a batch reports model failures,
resolve the upstream issue and allow 30 seconds before retrying those rows.

```sh
curl --fail-with-body -X POST -H 'Content-Type: application/json' \
  'http://localhost:8787/api/messages/backfill'
```

### Apply the production database migration

The Worker can initialize the message and classification tables using its existing D1 binding.
To apply the migrations ahead of deployment, run Wrangler from a Cloudflare account with write
access to the production database. The template's GitHub workflow deploys the Worker.
[Cloudflare D1 migration commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/#d1-migrations-apply)

```sh
pnpm exec wrangler d1 migrations apply hd1-threat-assessment-companion --remote
```

## Classify a message from the command line

Two command-line classifiers rate one message on the 1–5 threat levels annotated in
`sample-abuse.md`. They are separate from the Worker's classifier described above
(`src/lib/server/classify-message.ts`, severity 0–5 plus tags), which is the one `POST /api/messages`
uses.

### Jev threat assessment

`scripts/assess.ts` runs `src/lib/server/threat.ts` in three steps:

1. Code reads the sender from an `Email:` or `From:` line and checks whether the name appears in the
   email address.
2. One request to TypeSafe's Jev, through OpenRouter's System One endpoint, asks seven yes/no
   questions and returns a probability for each. The questions cover a vague threat, mention of
   violence, surveillance, a specific threat, personal details, a threat to kill, and whether the
   sender's name looks like a real person's. A marker counts when its probability is 0.5 or more.
3. Fixed rules turn the markers into a level.

Jev is pinned to the build `typesafe/jev-1.14-20261014`, so results don't change when TypeSafe
releases a new version. The script needs Node 22.12 or newer and the OpenRouter key in
`.env.development.local` (see [Settings and secrets](#settings-and-secrets)), but not
`pnpm install`.

```sh
scripts/assess.ts < message.txt          # one message
scripts/assess.ts --samples              # every message in sample-abuse.md, compared with its level
scripts/assess.ts --json < message.txt   # JSON instead of text
```

A message can start with the sender's details, as in `sample-abuse.md`:

```text
Email: Harold Devon [harrydevon@gmail.co.uk]

...the message text...
```

The output gives the level, the reasons, the sender, the probability for each marker, the Jev
build that answered, and the cost (about $0.000025 a message). `--model <id>` tries another System
One model. `pnpm -s assess` also works. Without `-s`, pnpm prints a header that breaks `--json`
output in a pipe.

To ask a model on your own server instead of OpenRouter (no OpenRouter key needed):

```sh
scripts/assess.ts --server http://localhost:8001 --model kev-latest < message.txt   # a System One server
scripts/assess.ts --laya < message.txt                                             # the Laya API, see below
```

`--server <url>` sends the same requests to `<url>/v1/systemone`, for a self-hosted decision model
that speaks TypeSafe's API, such as Kev on llama.cpp; `--model` names the model that server
expects. `--laya` sends them to the Laya API at `LAYA_URL` (default `http://127.0.0.1:8000`),
through the SSH tunnel described below. Laya only picks a label, so each of the seven yes/no
questions becomes its own request with the labels "yes" and "no".

It rates all five messages in `sample-abuse.md` at their annotated levels. The rules were written
from those same five messages, though, and none of them is level 3, so the level-3 rule is a guess.
Test it on new annotated messages before relying on it.

### Laya classifier

`laya_classify_stdin.py` sends a message to a Laya model on a separate server, through an SSH
tunnel to port 8000, and asks it to choose one of the five levels. `laya_classify_example.py` is
the original example, with fixed text and labels. Both scripts use only Python's standard library
and never load the model on your machine.

```sh
ssh -L 8000:localhost:8000 <laya-server>       # in another terminal
python3 laya_classify_stdin.py < message.txt
```

Replace `<laya-server>` with the SSH host of a server running the Laya API; ask the team for
access. Set `LAYA_URL` to reach a server some other way. The server must provide `POST /laya/classify`, which takes
`text`, `instructions` and `labels`. `requirements.txt` installs the `laya` Python package, which
you need only to run Laya on your own machine. It also needs PyTorch, which `requirements.txt`
doesn't list.

Laya couldn't tell the threat levels apart in testing. Asked to pick a level, its probabilities
were close to even, it never chose level 4, and it rated the knife threat in `sample-abuse.md` as
level 3. Asked the seven yes/no questions (`scripts/assess.ts --laya --samples`), it answers yes
to nearly all of them, so it rates every sample level 5 and matches only the one that is. Use the
Jev assessment instead.

## Run the template page on your laptop

You need Node 22.12 or newer and pnpm (`npm i -g pnpm`).

```sh
pnpm install
# paste the block from your project's page (Environment) into .env.development.local
pnpm dev                          # http://localhost:5173
```

`pnpm preview` builds the app and runs it in the same runtime as Cloudflare, at
`http://localhost:8787`. Your database (`DB`) and file bucket (`BUCKET`) run locally through
Wrangler (in `.wrangler/`), so nothing you do on your laptop touches the live app's data.

## Working together

Everyone in the project can push branches to this repo and open pull requests. Only people with
full access (on the project page) can change `main`, by pushing to it or merging a pull request: a
rule on the repo enforces that. Code on `main` deploys with the deploy token and runs with the app's
secrets, so read a pull request before you merge it.

## Settings and secrets

- **Plain settings** (not secret) for the live app are in `wrangler.jsonc` (`"vars"`), and the build
  command is in `.github/workflows/deploy.yml`: change them with a commit, like any other code.
- **On your laptop** the app uses `.env.development`, committed, with laptop-safe values: the
  app's address `http://localhost:8787`, and email over SMTP to
  [Mailpit](https://mailpit.axllent.org) (run `npx mailpit`, read mail at `http://localhost:8025`).
- **Secrets** are on your project's page in the hack day app, in the Environment section, for
  people with full access (and organisers). It lists every secret the app uses, including the ones the hack day
  set: your LLM key (`OPENROUTER_API_KEY`) and the Cloudflare deploy token and account id.
  Add, change or remove your own; change the hack day's, or reset them to their original value.
  Each secret goes into the live app (the Worker) straight away, with no deploy: the app reads
  it while it runs, through `src/env.ts`. Secrets never go into this repo or the build. The only
  ones on GitHub are the deploy token and account id, in this repo's `production` environment,
  which only `main` can deploy from: `.github/workflows/deploy.yml` reads them by name in its
  Deploy step and nowhere else, and a workflow on any other branch gets neither.
  Names your app or its build already use are refused (bindings like `DB`, plain settings like
  `SITE_URL`, and names starting `GITHUB_`, `CLOUDFLARE_` or `WRANGLER_`, `NODE_OPTIONS` and
  similar).
- **Secrets on your laptop**: tick "Use in local dev" on a secret (the LLM key is ticked already)
  and copy the block from the project page into a file called `.env.development.local` here. It
  wins over `.env.development` in both `pnpm dev` and `pnpm preview` (which makes an empty one if
  you have none), and git ignores it. **Never commit it, or paste a secret into the doc or a chat: this repository is
  public.**

Read secrets in server code only (under `src/lib/server/`, or `+page.server.ts`), from
`$app/env/private`, so they never reach a browser. They are read when the app runs, not when it
builds.

The LLM key works with any model on [openrouter.ai/models](https://openrouter.ai/models) through
the OpenAI-compatible API at `https://openrouter.ai/api/v1`. Set `OPENROUTER_MODEL` to pick one;
the default, `openrouter/auto`, lets OpenRouter choose. The whole project shares its credit, and
it stops working 72 hours after the event starts.

The key is for your app to use while it runs, for its AI features. It isn't for coding agents or
other AI tools that help you write the code (Claude Code, Cursor, Copilot and so on): use your own
for those.

## Your app's database, files and email

When the hack day app made this repo, it gave your app its own Cloudflare resources, named after
the repo, and wrote them into `wrangler.jsonc`. Keep the binding names. In SvelteKit 3 server code,
import `env` from `cloudflare:workers` to access the bindings.
[SvelteKit 3 Cloudflare adapter documentation](https://svelte.dev/docs/kit/migrating-to-sveltekit-3#Adapters-adapter-cloudflare)

| Binding  | What                                                                                                                                                  |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB`     | A [D1](https://developers.cloudflare.com/d1/) (SQLite) database                                                                                       |
| `BUCKET` | An [R2](https://developers.cloudflare.com/r2/) bucket for files                                                                                       |
| `EMAIL`  | [Sending email](https://developers.cloudflare.com/email-routing/email-workers/send-email-workers/) from `<this-repo-name>@poteris.dev`, and only that |

Mail sent to `<this-repo-name>@poteris.dev` is passed to the app's Worker (its `email` handler).

**Scheduled jobs:** your app may have at most **3** cron triggers (`"triggers": { "crons": [...] }`
in `wrangler.jsonc`). A deploy with more is refused, with a message saying why. The hack day app
also checks your deployed app: more than 3 shows to your project and the organisers, who may pause
your deploys.

**Keep your own bindings.** The hack day app checks what your deployed app is bound to. If it is
bound to another database or bucket, sends email as another address, or uses other Cloudflare
services, its deploys are paused until an organiser unpauses them.

## Where things are

| Path                           | What                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `src/routes/+page.svelte`      | The page                                                                           |
| `src/routes/+page.server.ts`   | The form action that calls the LLM, and its prompt                                 |
| `src/lib/server/llm.ts`        | The OpenRouter calls, chat and System One (Jev); server-only, so the key never reaches the browser |
| `src/lib/server/classify-message.ts` | The Worker's classifier: severity 0–5 and tags for each message the API stores |
| `src/lib/server/threat.ts`     | The Jev threat assessment: 1–5 levels from `sample-abuse.md`, command line only    |
| `scripts/assess.ts`            | Runs the Jev threat assessment from the command line                               |
| `laya_classify_stdin.py`       | Asks a Laya model on another server to pick a threat level (reads stdin)           |
| `laya_classify_example.py`     | The original Laya example, with fixed text and labels                              |
| `src/env.ts`                   | Environment variables the app reads                                                |
| `.env.development`             | Settings for your laptop (secrets go in `.env.development.local`, never committed) |
| `.github/workflows/deploy.yml` | Build and deploy on every push to `main`                                           |

Add a page by adding a folder under `src/routes/` with a `+page.svelte` in it. Code under
`src/lib/server/` can only run on the server.

## After the event

Apps on hack day hosting may be taken down after the event, and the project's LLM key stops
working. To keep going, fork this repository to your own account.

## Content

[Slides](https://claude.ai/artifact/KcqVBFHUBXyUcM2c7ZvRtW#slide-3dd33bdac6c2)

## Licence

GNU Affero General Public License v3.0 or later (AGPL-3.0): anyone, charities included, can use
and build on what you make, and anyone who runs a changed version as a web app has to share their
changes too. See `LICENSE`. The hack day terms ask for an open source licence approved by the Open
Source Initiative (https://opensource.org/licenses), so you can switch to another one of those.
