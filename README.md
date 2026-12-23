# AI Job Board — live demo

Pulls real jobs from five public job APIs, normalizes and dedupes them, ranks them for a
candidate profile, detects how each job is applied to (email vs. company application form),
serves a live web feed, and pushes an hourly digest to a Telegram channel.

Live page: **https://ai-job-board-lake.vercel.app** (see deployment output for the exact URL)
Feed API: `/api/jobs` · Refresh + Telegram push: `/api/refresh`

## Pipeline

| Step | Where | What it does |
|---|---|---|
| Pull | `lib/sources.js` | Remotive, Arbeitnow, Jobicy, Himalayas, RemoteOK — all public JSON APIs, fetched in parallel, one failure never kills the run |
| Normalize | `lib/sources.js` | title, company, location, remote flag, url, posted date, tags, employment type, salary |
| Dedupe | `lib/rank.js` → `dedupe()` | same title+company from two boards collapses into one job that keeps every source it came from |
| Rank | `lib/rank.js` → `scoreJob()` | weighted keyword match (title ×3, tags ×2, description ×1), recency bonus, location fit (Egypt/MENA/Worldwide up, US-only/Europe-only down), seniority fit (senior/lead ×0.55, junior ×1.15) |
| Apply route | `lib/rank.js` → `detectApplyRoute()` | pulls an application email out of the description (→ "apply by email"), else identifies the ATS (Greenhouse, Lever, Workable, Ashby…) or the board page (→ "application form") |
| Deliver | `lib/telegram.js`, `api/refresh.js` | top 8 jobs as an HTML Telegram message with the apply route and a link per job |
| Serve | `index.html`, `app.js`, `api/jobs.js` | live feed with search, source/route filters, match scores, and a browser-side "applied" tracker |

## Telegram setup

1. `@BotFather` → `/newbot` → copy the token.
2. Create a channel, add the bot as an administrator with "Post messages".
3. Set the environment variables on the deployment:

```bash
vercel env add TELEGRAM_BOT_TOKEN production   # the BotFather token
vercel env add TELEGRAM_CHAT_ID production     # @channelusername or the numeric -100… id
vercel env add CRON_SECRET production          # optional: protects /api/refresh
vercel env add BOARD_URL production            # optional: link back to the board in the digest
```

4. `vercel deploy --prod` again, then hit `/api/refresh` once to push a real digest.

The hourly refresh is a Vercel Cron entry in `vercel.json` (`0 * * * *`). On the Hobby plan
Vercel only runs crons once a day, so change the schedule to `0 8 * * *` there, or trigger
`/api/refresh` from any external scheduler (GitHub Actions, cron-job.org) every hour.

## Local run

```bash
node scripts/build-feed.js          # writes jobs.json and prints the digest
npx serve .                         # or any static server; the page falls back to jobs.json
```

## Demo scope vs. production

Working for real: live pulls, dedupe, ranking, apply-route detection, web feed, Telegram push.

Demo-only: the "applied" checkbox is stored in the browser (localStorage), not in a database.
Production needs (a) a database keyed by user, (b) an inbox watcher (IMAP/Gmail API) that marks a
job applied when an application email goes out, and (c) per-user keyword profiles instead of the
one profile in `lib/rank.js`.
