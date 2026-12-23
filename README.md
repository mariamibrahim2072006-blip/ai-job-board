# AI Job Board

Pulls real jobs from five public job APIs, dedupes and ranks them for a candidate profile,
tracks each application through a status machine, detects how each job is applied to
(email vs. company application form), keeps a per-user profile and CV, generates a tailored CV
and cover letter per job, reads employer replies to move applications, and pushes a digest to Telegram.

- Dashboard: https://ai-job-board-one.vercel.app
- Pipeline admin: https://ai-job-board-one.vercel.app/admin.html
- Demo account (demo data only, no personal information): `demo@ai-job-board.local` / `demo-dashboard-2026`
- API: `/api/jobs`, `/api/status`, `/api/status?admin=1`, `/api/profile`, `/api/applications`, `/api/inbox`, `/api/submit`, `/api/cron`, `/api/refresh`

## How it works

```
5 public job APIs ──► collector (Python, retries + backoff) ──► POST /api/ingest
                                                                     │
                                                              Postgres (Neon)
                                                                     │
        ┌──────────────┬──────────────┬──────────────┬──────────────┴────────┐
        ▼              ▼              ▼              ▼                       ▼
   /api/jobs     /api/applications  /api/profile  /api/inbox          /api/refresh
   dashboard     status machine     CV + tailor   email watcher       Telegram digest
```

| Layer | Where | What it does |
|---|---|---|
| Sources | `lib/sources.js`, `collector/collect.py` | Remotive, Arbeitnow, Jobicy, Himalayas, RemoteOK. Every job links back to its source listing. |
| Scoring | `lib/rank.js`, `collector/collect.py` | weighted keywords (title ×3, tags ×2, description ×1), recency, location fit, seniority fit. Same weights in both. |
| Dedupe | `fingerprint()` + `UNIQUE(fingerprint)` | one row per real job, keeping every board that carried it. |
| Accounts | `lib/auth.js`, `api/auth.js` | scrypt password hashes, server-side sessions in a HttpOnly cookie, 30 days. |
| Storage | `db/schema.sql` | `users`, `sessions`, `jobs`, `sources`, `applications`, `application_events`, `answers`, `needs_you`, `collector_runs`, `test_ats_submissions`. |
| Status machine | `lib/store.js` | `discovered → queued → needs_you → filled → submitted → acknowledged → interview / rejected`, enforced server-side, every change written to `application_events` with its evidence. |
| Needs-you | `lib/store.js`, `api/profile.js` | a submit without the required answers opens one question per missing field and never fills a value itself. Answering every question moves the application to `filled`. |
| CV + tailoring | `lib/tailor.js`, `api/profile.js` | parses a pasted/uploaded CV into profile fields, then builds a CV and cover letter per job with a trace for every line. No LLM: templated from stored facts only. |
| Inbox watcher | `lib/inbox.js`, `api/inbox.js` | classifies employer replies (acknowledged / rejected / interview), matches them to the right application, and moves it with the email id as evidence. |
| Forms layer | `api/submit.js`, `api/test-ats.js` | submits only to the test tenant we own; refuses every real employer with `no_public_endpoint`. |
| Admin | `admin.html`, `api/status.js` | per-source health, collector runs, applications by status, alert when a source is failing. |
| Tests | `tests/state.test.js` | 13 tests over the state machine, the needs-you rules, the submit guard, inbox classification/matching, dedupe, scoring and the tailoring trace. `npm test` |

## What is real today (verified, not assumed)

- Live pulls from five APIs: 532 jobs pulled, 522 unique after dedupe, ~1.6 s per run; per-source health recorded.
- Postgres persistence across redeploys and devices; dedupe enforced by a unique fingerprint.
- Accounts: signup, signin, signout, sessions. Two accounts were checked against the live API - Alice sees her one tracked job, Bob sees none, anonymous calls get 401.
- Status machine: illegal moves are refused (`acknowledged → queued` returns "allowed: none"), legal ones leave an event row with evidence.
- Needs-you queue: submit with missing answers returns the missing fields and opens the questions; answering the last one moves the application to `filled`.
- CV: parse stores name, email, phone, links, summary, experience, education, skills, projects with provenance `resume`.
- Tailoring: every generated line carries a trace entry naming its source field; anything absent from the profile is listed in `missing` and left out.
- Inbox watcher against the fixture mailbox: 3 emails classified acknowledged / rejected / interview, each matched to the right application, two applied with `email:<id>` evidence; the third was correctly refused because that application was only `queued`, never submitted.
- Forms layer: a real POST to the test tenant returns a confirmation id stored as evidence, moving the application to `acknowledged`. Real employers are refused.
- Telegram: a real digest lands in the configured chat.
- Tests: 13/13 passing. They caught two real gaps in the tailoring trace (skills and projects lines were not traced), both fixed.

## What needs the client's own accounts

| Capability | Needs | Why |
|---|---|---|
| Their Telegram channel | bot token from @BotFather + bot added as channel admin | the token belongs to their bot |
| Posting to real ATS accounts (Greenhouse, Lever, Workable, …) | API credentials or a signed-in session per ATS | applications are sent as them |
| Reading real employer replies | mailbox access (IMAP/Gmail API) via `INBOX_MODE=imap` + `IMAP_URL` | reads their mail; the connector is behind that setting and currently returns 501 until configured |
| Their own database | a Neon/Vercel Postgres project (free tier is enough) | currently a separate database on a shared free Neon project |
| Private or paid job feeds | their subscription keys | licensing |

## Free-tier limits, stated plainly

- **Vercel Hobby**: 12 serverless functions per deployment (this project uses 12, so new endpoints must merge into an existing one), cron jobs run **once a day** (collector 08:00 UTC, digest 08:10 UTC), functions capped at 60 s.
- **Neon free**: 0.5 GB storage, compute suspends when idle, 100 CU-hours/month. ~520 job rows is a few MB.
- **Source APIs**: Remotive and RemoteOK require attribution and a link back (both are in the UI and the digest); Himalayas, Jobicy and Arbeitnow publish public JSON endpoints. Nothing is scraped.
- **Scoring** is keyword-based and transparent, not a trained model.

## Not built yet

- PDF and DOCX CV parsing (only pasted text and .txt/.md uploads are parsed).
- Real ATS submission and real mailbox connection (both gated behind settings and credentials).
- Per-user keyword profiles (the scoring weights are shared).
- Hourly scheduling on the free plan.

## Run locally

```bash
node scripts/build-feed.js             # one offline pull -> jobs.json
python3 collector/collect.py --dry-run # collector without writing
npm test                               # the test suite
npx serve .                            # static preview
```

## Environment variables

| Key | Used by | Notes |
|---|---|---|
| `DATABASE_URL` | all API routes | Postgres connection string |
| `INGEST_TOKEN` | `/api/ingest` | shared secret for the Python collector |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | `/api/refresh`, `/api/cron` | bot + target chat |
| `BOARD_URL` | digest footer | link back to the dashboard |
| `CRON_SECRET` | collector/cron endpoints | optional `?secret=` guard |
| `INBOX_MODE`, `IMAP_URL` | `/api/inbox` | `imap` switches the watcher to a real mailbox once credentials exist |

Secrets live only in the deployment environment. No `.env` is committed.

## Interface design

The interface is light and open: white surfaces, one rounded stat band, bordered cards with
generous padding, pill chips, and a single accent colour. The structure follows option 3 of the
design round (a card-based, roomy layout with one stat band, pill chips and sentence-case card
headings); the colour comes from option 1, which is Upwork's published palette:

| Token | Value | Where |
|---|---|---|
| `--accent` | `#108A00` | primary buttons, healthy-source dot |
| `--accent-deep` | `#13544E` | stat numerals, "queued" status pill, trace labels |
| `--text` | `#181818` | body and headings |
| `--muted` | `#5E6D66` | meta lines, labels |
| `--link` | `#086ADD` | job title hover, apply-by-email badge |
| `--tint` / `--tint-line` | `#F4FAF2` / `#CFE3CA` | stat band, applied jobs |

No dark surfaces, no gradients, no card shadows.

**Type.** Upwork's real faces (PP Neue Montreal plus a custom serif) and Fiverr's Macan are
licensed or custom, so neither is shipped. The site self-hosts **General Sans** from Fontshare
(free for personal and commercial use) in `fonts/`, declared in `fonts.css`: 400 body, 500 labels
and buttons, 600 headings. Satoshi is also vendored in `fonts/` and can be swapped by changing
`--ui` in `styles.css`. Nothing is hotlinked from a third-party CDN.

The explored directions are kept in `design/` as stylesheets (`opt-a.css` Upwork palette with a
filter rail, `opt-b.css` Toptal palette, `opt-c.css` Fiverr palette, `opt-d.css` a mix) for
reference. They are not linked from any page.
