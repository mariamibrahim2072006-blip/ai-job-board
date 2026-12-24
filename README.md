# AI Job Board

A job search that does the boring parts for you. It pulls real openings from five public job
boards, removes the duplicates, ranks what is left against a candidate's profile, keeps track of
every application and its status, writes a tailored CV and cover letter for a specific job, and
sends a short digest to Telegram every morning.

- **Dashboard:** https://ai-job-board-one.vercel.app
- **Pipeline admin:** https://ai-job-board-one.vercel.app/admin.html
- **Demo account** (placeholder data, no personal information): `demo@ai-job-board.local` / `demo-dashboard-2026`
- **Tests:** `npm test` — 13 passing

## What it does, in plain language

1. **Collects.** Every morning a Python collector asks Remotive, Arbeitnow, Jobicy, Himalayas and
   RemoteOK for their current openings, with retries and backoff. Nothing is scraped from a site
   that does not publish an API.
2. **Cleans up.** Titles and companies are normalised, and the same job posted on three boards
   becomes one row that remembers all three. About 520 jobs are stored; the dashboard shows the
   best 120.
3. **Ranks.** Each job gets a score from the words in its title, tags and description, plus how
   recent it is, whether the location works, and whether the seniority fits. The scoring is
   keyword-based and transparent: every job shows which words matched.
4. **Routes.** Each job is marked as apply-by-email, apply-on-the-company-site, or apply-through-a-form,
   so you know what you are walking into before you click.
5. **Tracks.** An application moves through `seen → queued → needs you → filled → submitted →
   acknowledged → interview / rejected`. The server refuses moves that make no sense, and every
   change is written down with the evidence that caused it.
6. **Asks you.** If a form needs an answer that is not in your profile, the app does not invent one.
   It opens a question in the "Needs you" panel, and the application waits until you answer.
7. **Tailors.** For any job it builds a CV and a cover letter from your stored profile, and shows
   where every line came from. Anything missing from your profile is listed and left out.
8. **Reads replies.** The inbox watcher classifies employer email (acknowledged, rejected,
   interview) and moves the matching application forward, with the email id as evidence.
9. **Delivers.** The top jobs go to Telegram as a short digest, with the apply route for each one.

## Screens

| Page | What it shows |
|---|---|
| Dashboard `/` | Stat strip, filters, ranked jobs with their score and status, your applications, the needs-you queue, and the Telegram digest text. |
| Admin `/admin.html` | Source health, collector runs, applications by status, and alerts when a source keeps failing. |
| Profile & CV | Paste or upload a CV (`.txt` / `.md`), see the parsed fields, and read the tailored documents with their trace. |

The interface is light, wide and readable on a phone: the stat band and filters reflow, the job
cards stack, the side panels move below the feed, and the admin tables scroll inside their own
card instead of pushing the page sideways.

## How it is built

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
| Sources | `lib/sources.js`, `collector/collect.py` | the five public APIs, with per-source health recorded |
| Scoring | `lib/rank.js`, `collector/collect.py` | weighted keywords (title ×3, tags ×2, description ×1), recency, location and seniority fit — the same weights on both sides |
| Dedupe | `fingerprint()` + `UNIQUE(fingerprint)` | one row per real job, keeping every board that carried it |
| Accounts | `lib/auth.js`, `api/auth.js` | scrypt password hashes, server-side sessions in a HttpOnly cookie, 30 days |
| Storage | `db/schema.sql` | `users`, `sessions`, `jobs`, `sources`, `applications`, `application_events`, `answers`, `needs_you`, `collector_runs`, `test_ats_submissions` |
| Status machine | `lib/store.js` | legal moves only, each one written to `application_events` with its evidence |
| Needs you | `lib/store.js`, `api/profile.js` | one question per missing field; answering them all moves the application to `filled` |
| CV + tailoring | `lib/tailor.js`, `api/profile.js` | parses a CV into profile fields, then builds a CV and letter per job with a trace for every line. No LLM: templated from stored facts only |
| Inbox watcher | `lib/inbox.js`, `api/inbox.js` | classifies replies, matches them to the right application, records the email id as evidence |
| Forms layer | `api/submit.js`, `api/test-ats.js` | submits only to the test tenant we own; refuses every real employer with `no_public_endpoint` |
| Admin | `admin.html`, `api/status.js` | source health, collector runs, applications by status, failure alerts |
| Demo data | `scripts/seed-demo.mjs` | placeholder profile and one example of every application state |
| Tests | `tests/state.test.js` | state machine, needs-you rules, submit guard, inbox classification and matching, dedupe, scoring, tailoring trace |

## What is real today (checked, not assumed)

- Live pulls from five APIs with per-source health recorded in Postgres.
- Dedupe enforced by a unique fingerprint: the same job on several boards is one row.
- Accounts and sessions: signup, signin, signout. Two accounts were checked against the live API —
  each sees only its own applications, and anonymous calls get 401.
- The status machine refuses illegal moves and records legal ones with evidence.
- The needs-you queue: submitting without the required answers opens one question per missing
  field and sends nothing; answering the last one moves the application to `filled`.
- CV parsing stores name, email, phone, links, summary, experience, education, skills and projects,
  each with provenance `resume`.
- Tailoring traces every generated line to a profile field, and lists what was missing.
- Inbox watcher against the fixture mailbox: three emails classified acknowledged / rejected /
  interview, matched to the right applications; one was correctly refused because that application
  was never submitted.
- Forms layer: a real POST to the test tenant returns a confirmation id, stored as evidence.
- Telegram: a real digest lands in the configured chat.
- 13/13 tests passing, on the deployed code.

## What needs your own accounts

| Capability | Needs | Why |
|---|---|---|
| Your Telegram channel | a bot token from @BotFather, bot added as channel admin | the bot belongs to you |
| Posting to real ATS accounts (Greenhouse, Lever, Workable…) | API credentials or a signed-in session per ATS | applications are sent as you |
| Reading real employer replies | mailbox access via `INBOX_MODE=imap` + `IMAP_URL` | it reads your mail; the connector returns 501 until configured |
| Your own database | a Neon or Vercel Postgres project (free tier is enough) | this one runs on a separate database in a shared free project |
| Private or paid job feeds | your subscription keys | licensing |

## Limits, stated plainly

- **Vercel Hobby:** 12 serverless functions per deployment (this project uses all 12, so new
  endpoints merge into existing ones), cron jobs run once a day (collector 08:00 UTC, digest 08:10
  UTC), functions capped at 60 s.
- **Neon free:** 0.5 GB storage, compute suspends when idle, 100 CU-hours a month.
- **Source APIs:** Remotive and RemoteOK require attribution and a link back (both are in the UI and
  the digest). Himalayas, Jobicy and Arbeitnow publish public JSON endpoints.
- **Scoring** is keyword-based and visible, not a trained model.
- **Not built yet:** PDF and DOCX CV parsing (pasted text and `.txt`/`.md` only), real ATS
  submission, a real mailbox connection, and per-user scoring weights.

## Run it locally

```bash
npm install
export DATABASE_URL=postgres://...
psql "$DATABASE_URL" -f db/schema.sql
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
| `CRON_SECRET` | collector and cron endpoints | optional `?secret=` guard |
| `INBOX_MODE`, `IMAP_URL` | `/api/inbox` | `imap` switches the watcher to a real mailbox once credentials exist |

Secrets live only in the deployment environment. No `.env` is committed.

## The assistant

There is an assistant in the dashboard, and it is **switched off by default**. With no credential it
says so and sends nothing anywhere; it never falls back to canned answers.

When a credential is set (`AI_API_KEY`, or `GROQ_API_KEY`, with optional `AI_BASE_URL` and `AI_MODEL`
for any OpenAI-compatible free provider) it can:

- explain why a job fits the profile, from the job text and the profile fields,
- draft an answer to a needs-you question as editable text - it never submits anything,
- summarise what the tailored CV and letter changed and why,
- answer questions about the pipeline.

**What leaves the app is small and named.** Contact details (email, phone, links) and salary
expectations are never sent; the prompt builders in `lib/ai.js` return the exact list of fields they
send, and the interface prints that list above the answer. The pipeline question sends only job
titles and statuses. Prompts are instructed to use only the given facts and to say what is missing
rather than invent experience.

Turning it on for real candidate data is a decision for the account owner, not a default: the
deployment ships with no key, and the demo account's data is placeholder content.

## Languages

The interface runs in English and Arabic. A button in the header switches language in place, sets
the document to right-to-left for Arabic, and remembers the choice in `localStorage`. Every string
lives in `i18n.js`; job titles, company names and the source names stay in their original language,
as do the stack and product names. Arabic mode mirrors the stat band, filters, cards, badges, action
rows, side panels and the admin tables, and the numeric columns stay right-aligned.

## Design

The interface is light and open: white surfaces, one rounded stat band, bordered cards with
generous padding, pill chips, and a single accent colour. The structure follows option 3 of the
design round (card-based, roomy, one stat band, pill chips, sentence-case card headings); the
colour comes from option 1, which is Upwork's published palette:

| Token | Value | Where |
|---|---|---|
| `--accent` | `#108A00` | primary buttons, healthy-source dot |
| `--accent-deep` | `#13544E` | stat numerals, "queued" status pill, trace labels |
| `--text` | `#181818` | body and headings |
| `--muted` | `#5E6D66` | meta lines, labels |
| `--link` | `#086ADD` | job title hover, apply-by-email badge |
| `--tint` / `--tint-line` | `#F4FAF2` / `#CFE3CA` | stat band, applied jobs |

Numbers are treated as a display face: stat figures 30 px at weight 600 with tabular figures and
tight tracking, match scores 24 px, each with a muted 12 px label underneath. Every block closes
with a light 1 px hairline so the page reads as separate sections without heavy boxes.

**Type.** Upwork's real faces (PP Neue Montreal plus a custom serif) and Fiverr's Macan are licensed
or custom, so none of them is shipped. The site self-hosts **General Sans** from Fontshare (free for
personal and commercial use) in `fonts/`, declared in `fonts.css`: 400 body, 500 labels and buttons,
600 headings. Satoshi is vendored next to it and swaps in by changing `--ui` in `styles.css`. Nothing
is hotlinked from a third-party CDN.

The explored directions are kept in `design/` as stylesheets (`opt-a.css` Upwork palette with a
filter rail, `opt-b.css` Toptal palette, `opt-c.css` Fiverr palette, `opt-d.css` a mix) for
reference. They are not linked from any page.
