-- AI Job Board schema (Postgres / Neon). Safe to re-run.
CREATE TABLE IF NOT EXISTS sources (
  name                  TEXT PRIMARY KEY,
  last_run_at           TIMESTAMPTZ,
  last_ok_at            TIMESTAMPTZ,
  last_error            TEXT,
  jobs_last_run         INTEGER NOT NULL DEFAULT 0,
  consecutive_failures  INTEGER NOT NULL DEFAULT 0,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id            TEXT PRIMARY KEY,                 -- source-prefixed id
  fingerprint   TEXT NOT NULL UNIQUE,             -- normalized title+company, the dedupe key
  title         TEXT NOT NULL,
  company       TEXT,
  location      TEXT,
  remote        BOOLEAN DEFAULT false,
  url           TEXT,
  posted_at     TIMESTAMPTZ,
  source        TEXT NOT NULL,
  sources       TEXT[] NOT NULL DEFAULT '{}',
  tags          TEXT[] NOT NULL DEFAULT '{}',
  employment    TEXT,
  salary        TEXT,
  description   TEXT,
  score         INTEGER NOT NULL DEFAULT 0,
  matched       TEXT[] NOT NULL DEFAULT '{}',
  seniority     TEXT,
  apply_method  TEXT,                             -- email | form | link
  apply_email   TEXT,
  ats           TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_score_idx ON jobs (score DESC);
CREATE INDEX IF NOT EXISTS jobs_method_idx ON jobs (apply_method);
CREATE INDEX IF NOT EXISTS jobs_seen_idx ON jobs (last_seen_at DESC);

CREATE TABLE IF NOT EXISTS applications (
  id                BIGSERIAL PRIMARY KEY,
  job_id            TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  user_key          TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'discovered',
  channel           TEXT,
  last_evidence     TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (job_id, user_key),
  CONSTRAINT applications_status_chk CHECK (status IN
    ('discovered','queued','needs_you','filled','submitted','acknowledged','interview','rejected'))
);
CREATE INDEX IF NOT EXISTS applications_user_idx ON applications (user_key, status);

CREATE TABLE IF NOT EXISTS application_events (
  id             BIGSERIAL PRIMARY KEY,
  application_id BIGINT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  from_status    TEXT,
  to_status      TEXT NOT NULL,
  note           TEXT,
  evidence       TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS application_events_app_idx ON application_events (application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS answers (
  id          BIGSERIAL PRIMARY KEY,
  user_key    TEXT NOT NULL,
  field_key   TEXT NOT NULL,
  value       TEXT NOT NULL,
  provenance  TEXT NOT NULL,          -- user_typed | profile | resume
  source_ref  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_key, field_key)
);

CREATE TABLE IF NOT EXISTS needs_you (
  id             BIGSERIAL PRIMARY KEY,
  application_id BIGINT REFERENCES applications(id) ON DELETE CASCADE,
  field_key      TEXT NOT NULL,
  question       TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS needs_you_open_idx ON needs_you (resolved_at) WHERE resolved_at IS NULL;

-- Controlled test tenant used by the forms layer. Nothing here ever reaches a real employer.
CREATE TABLE IF NOT EXISTS test_ats_submissions (
  id               BIGSERIAL PRIMARY KEY,
  confirmation_id  TEXT NOT NULL UNIQUE,
  job_id           TEXT,
  user_key         TEXT,
  payload          JSONB NOT NULL,
  received_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Accounts and sessions (phase 7). user_key on applications/answers holds 'u<id>'.
CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS collector_runs (
  id         BIGSERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  took_ms    INTEGER,
  pulled     INTEGER,
  unique_jobs INTEGER,
  stored     INTEGER,
  failed_sources TEXT[],
  runner     TEXT
);
