# AI Job Board

Pulls real jobs from five public job APIs, dedupes and ranks them for a candidate profile,
tracks each application through a status machine, detects how each job is applied to
(email vs. company application form), serves a live dashboard, and pushes a digest to Telegram.

- Live dashboard: https://ai-job-board-one.vercel.app
- Feed API: `GET /api/jobs`
- Health (per-source): `GET /api/health`
- Collector run: `GET /api/collector.py` (Python) or `GET /api/collect`
- Telegram digest: `GET /api/refresh`
- Both in one scheduled pass: `GET /api/cron`

## Pipeline

```
5 public job APIs ──► collector (Python, retries + backoff)
                        │  normalize · score · dedupe
                        ▼
                 POST /api/ingest ──► Postgres (Neon)
                                        │
                     ┌──────────────────┼───────────────────┐
                     ▼                  ▼                   ▼
              GET /api/jobs      /api/applications     /api/refresh
              (dashboard)        (status machine)      (Telegram digest)
```

| Layer | File | Notes |
|---|---|---|
| Sources | `lib/sources.js`, `collector/collect.py` | Remotive, Arbeitnow, Jobicy, Himalayas, RemoteOK. Every job links back to its source listing. |
| Scoring | `lib/rank.js`, `collector/collect.py` | weighted keywords (title ×3, tags ×2, description ×1), recency, location fit, seniority fit. Identical weights in both implementations. |
| Dedupe | `fingerprint()` in both, `UNIQUE(fingerprint)` in Postgres | same title+company from two boards is one row that keeps every source. |
| Storage | `db/schema.sql` | `sources`, `jobs`, `applications`, `application_events`, `answers`, `needs_you`, `test_ats_submissions`. |
| Status machine | `lib/store.js` | `discovered → queued → needs_you → filled → submitted → acknowledged / rejected`, transitions enforced server-side, every change written to `application_events` with its evidence. |
| Forms layer | `api/submit.js`, `api/test-ats.js` | submits only to the test tenant we own; refuses every other employer with `no_public_endpoint`. |
| Delivery | `lib/telegram.js`, `api/refresh.js` | HTML digest of the top 8 jobs with the apply route for each. |

## What is real today (verified, not assumed)

- Live pulls from five APIs: 532 jobs pulled, 522 unique after dedupe, ~1.5 s per run.
- Postgres persistence: jobs, applications, status history and answers survive redeploys and are shared across devices. The applied tracker is no longer browser state.
- Status machine: `acknowledged → queued` is refused by the API; `submitted → acknowledged` is accepted; both leave an event row with evidence.
- Needs-you queue: submitting without the required answers opens one question per missing field and never fills a value itself. Answering a field closes its question.
- Forms layer: a real POST to our test tenant returns a confirmation id, which is stored as evidence and moves the application to acknowledged. Real employers are refused.
- Telegram: a real digest lands in the configured chat from the deployment (`/api/refresh`).

## What needs the client's own accounts

| Capability | Needs | Why it cannot be done for them |
|---|---|---|
| Their Telegram channel | a bot token from @BotFather + the bot added as channel admin | the token belongs to their bot |
| Posting to their ATS accounts (Greenhouse, Lever, Workable, …) | API credentials or a signed-in session for each ATS | applications are sent as them |
| Marking jobs "applied" automatically when an email goes out | access to their mailbox (IMAP/Gmail API) | reads their mail |
| Their own database | a Neon/Vercel Postgres project (free tier is enough) | currently on a shared free Neon database |
| Private job boards / paid feeds | their subscription keys | licensing |

## Free-tier limits, stated plainly

- **Vercel Hobby**: cron jobs run **once a day** (the repo uses 08:00 UTC for the collector and 08:10 UTC for the digest). Hourly needs Pro, or any external scheduler calling `/api/collector.py` and `/api/refresh`. Serverless functions are capped at 60 s here; a full collect takes ~2 s.
- **Neon free**: 0.5 GB storage, compute suspends when idle (first query after a pause is slower), 100 CU-hours/month. 522 job rows is a few MB.
- **Source APIs**: Remotive requires attribution and a link back to the listing (both are in the UI and the digest); RemoteOK requires attribution; Himalayas and Jobicy are public JSON endpoints; Arbeitnow publishes a public job-board API. None of them are scraped.
- **Scoring** is keyword-based, not a trained model. It is transparent (every card shows the keywords that earned its score) but it is not semantic matching.

## Not built yet (be honest with the client)

- Inbox watcher that flips a job to `applied`/`acknowledged` from real email replies. The status machine and evidence fields are ready for it.
- Per-user keyword profiles (the profile is one set of weights in `lib/rank.js` / `collector/collect.py`).
- Real ATS submission. Only the controlled test tenant is wired; a real ATS needs the client's credentials and its own rate-limit handling.

## Run locally

```bash
node scripts/build-feed.js            # one offline pull -> jobs.json
python3 collector/collect.py --dry-run # collector without writing anything
npx serve .                            # static preview of the dashboard
```

## Environment variables

| Key | Used by | Notes |
|---|---|---|
| `DATABASE_URL` | all API routes | Postgres connection string (Neon) |
| `INGEST_TOKEN` | `/api/ingest` | shared secret for the Python collector |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | `/api/refresh`, `/api/cron` | bot + target chat |
| `BOARD_URL` | digest footer | link back to the dashboard |
| `CRON_SECRET` | collector/cron endpoints | optional `?secret=` guard |

Secrets live only in the deployment environment. Nothing secret is committed: there is no `.env` in the repo, and `.gitignore` covers `.env` and `.vercel`.
