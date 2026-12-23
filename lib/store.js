import { sql } from './db.js';

const JOB_COLS = ['id','fingerprint','title','company','location','remote','url','posted_at','source',
  'sources','tags','employment','salary','description','score','matched','seniority',
  'apply_method','apply_email','ats'];

export function fingerprint(job) {
  const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return `${norm(job.title)}|${norm(job.company)}`;
}

// Bulk upsert; the fingerprint is the dedupe key so the same job from two boards is one row.
export async function upsertJobs(jobs) {
  if (!jobs.length) return { upserted: 0 };
  const CHUNK = 40;
  let upserted = 0;
  for (let i = 0; i < jobs.length; i += CHUNK) {
    const chunk = jobs.slice(i, i + CHUNK);
    const params = [];
    const rows = chunk.map((j) => {
      const vals = [
        j.id, j.fingerprint || fingerprint(j), j.title, j.company, j.location, !!j.remote, j.url,
        j.posted_at, j.source, j.sources || [j.source], j.tags || [], j.employment || '', j.salary || '',
        (j.description || '').slice(0, 6000), j.score || 0, j.matched || [], j.seniority || 'unspecified',
        j.apply_method || j.method || 'form', j.apply_email || j.email || null, j.ats || null,
      ];
      const placeholders = vals.map((v) => { params.push(v); return `$${params.length}`; });
      return `(${placeholders.join(',')})`;
    });
    const text = `
      INSERT INTO jobs (${JOB_COLS.join(',')})
      VALUES ${rows.join(',')}
      ON CONFLICT (fingerprint) DO UPDATE SET
        score = GREATEST(jobs.score, EXCLUDED.score),
        matched = EXCLUDED.matched,
        last_seen_at = now(),
        sources = (SELECT array_agg(DISTINCT s) FROM unnest(jobs.sources || EXCLUDED.sources) AS s),
        url = COALESCE(jobs.url, EXCLUDED.url),
        apply_method = EXCLUDED.apply_method,
        apply_email = COALESCE(EXCLUDED.apply_email, jobs.apply_email),
        ats = COALESCE(EXCLUDED.ats, jobs.ats)
      RETURNING id`;
    const res = await sql().query(text, params);
    upserted += res.length;
  }
  return { upserted };
}

export async function listJobs({ limit = 80, method = '', source = '', q = '', minScore = 0 } = {}) {
  const res = await sql().query(
    `SELECT * FROM jobs
      WHERE score >= $1
        AND ($2 = '' OR apply_method = $2)
        AND ($3 = '' OR $3 = ANY(sources))
        AND ($4 = '' OR title ILIKE '%'||$4||'%' OR company ILIKE '%'||$4||'%' OR array_to_string(tags,' ') ILIKE '%'||$4||'%')
      ORDER BY score DESC, posted_at DESC NULLS LAST
      LIMIT $5`,
    [minScore, method, source, q, limit]);
  return res;
}

export async function jobCounts() {
  const res = await sql().query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE apply_method='email')::int AS email,
            count(*) FILTER (WHERE apply_method='form')::int AS form,
            max(last_seen_at) AS last_seen
       FROM jobs`);
  return res[0];
}

export async function recordSourceHealth(runs) {
  for (const r of runs) {
    await sql().query(
      `INSERT INTO sources (name, last_run_at, last_ok_at, last_error, jobs_last_run, consecutive_failures, updated_at)
       VALUES ($1, now(), $2, $3, $4, $5, now())
       ON CONFLICT (name) DO UPDATE SET
         last_run_at = now(),
         last_ok_at = CASE WHEN $2 IS NULL THEN sources.last_ok_at ELSE $2 END,
         last_error = $3,
         jobs_last_run = $4,
         consecutive_failures = CASE WHEN $2 IS NULL THEN sources.consecutive_failures + 1 ELSE 0 END,
         updated_at = now()`,
      [r.name, r.ok ? new Date().toISOString() : null, r.ok ? null : (r.error || 'unknown error'), r.count || 0, r.ok ? 0 : 1]);
  }
}

export async function listSources() {
  return sql().query(`SELECT name, last_run_at, last_ok_at, last_error, jobs_last_run, consecutive_failures FROM sources ORDER BY name`);
}

export const STATUSES = ['discovered','queued','needs_you','filled','submitted','acknowledged','interview','rejected'];
export const TRANSITIONS = {
  discovered: ['queued','needs_you','submitted','rejected'],
  queued: ['needs_you','filled','submitted','rejected'],
  needs_you: ['filled','queued','submitted','rejected'],
  filled: ['submitted','needs_you','rejected'],
  submitted: ['acknowledged','interview','needs_you','rejected'],
  acknowledged: ['interview','rejected'],
  interview: ['acknowledged','rejected'],
  rejected: ['queued'],
};

export async function setApplicationStatus({ jobId, userKey, status, note, evidence, channel }) {
  if (!STATUSES.includes(status)) throw new Error(`unknown status: ${status}`);
  const current = await sql().query(
    `SELECT * FROM applications WHERE job_id=$1 AND user_key=$2`, [jobId, userKey]);
  let from = null;
  let appId;
  if (!current.length) {
    if (status !== 'discovered' && !(TRANSITIONS.discovered || []).includes(status)) {
      // first touch must start from discovered
      const ins = await sql().query(
        `INSERT INTO applications (job_id, user_key, status, channel, last_evidence)
         VALUES ($1,$2,'discovered',$3,$4) RETURNING id`, [jobId, userKey, channel || null, evidence || null]);
      appId = ins[0].id;
      from = 'discovered';
    } else {
      const ins = await sql().query(
        `INSERT INTO applications (job_id, user_key, status, channel, last_evidence)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`, [jobId, userKey, status, channel || null, evidence || null]);
      appId = ins[0].id;
      await sql().query(
        `INSERT INTO application_events (application_id, from_status, to_status, note, evidence)
         VALUES ($1,NULL,$2,$3,$4)`, [appId, status, note || null, evidence || null]);
      return { id: appId, status, from: null };
    }
  } else {
    const row = current[0];
    appId = row.id;
    from = row.status;
    if (from === status) return { id: appId, status, from, unchanged: true };
    const allowed = TRANSITIONS[from] || [];
    if (!allowed.includes(status)) {
      throw new Error(`cannot move from ${from} to ${status}; allowed: ${allowed.join(', ') || 'none'}`);
    }
  }
  await sql().query(
    `UPDATE applications SET status=$1, updated_at=now(), last_evidence=COALESCE($2,last_evidence),
       channel=COALESCE($3,channel) WHERE id=$4`, [status, evidence || null, channel || null, appId]);
  await sql().query(
    `INSERT INTO application_events (application_id, from_status, to_status, note, evidence)
     VALUES ($1,$2,$3,$4,$5)`, [appId, from, status, note || null, evidence || null]);
  return { id: appId, status, from };
}

export async function listApplications(userKey) {
  return sql().query(
    `SELECT a.id, a.job_id, a.status, a.channel, a.updated_at, a.last_evidence,
            j.title, j.company, j.url, j.apply_method, j.score
       FROM applications a JOIN jobs j ON j.id = a.job_id
      WHERE a.user_key = $1
      ORDER BY a.updated_at DESC`, [userKey]);
}

export async function applicationHistory(userKey, jobId) {
  return sql().query(
    `SELECT e.from_status, e.to_status, e.note, e.evidence, e.created_at
       FROM application_events e
       JOIN applications a ON a.id = e.application_id
      WHERE a.user_key = $1 AND a.job_id = $2
      ORDER BY e.created_at ASC`, [userKey, jobId]);
}


// ---- answers + needs_you -------------------------------------------------
// Nothing is invented: a field is only ever filled from an answer the user gave
// (provenance user_typed) or from a stored profile value they confirmed.
export const REQUIRED_FIELDS = {
  email: [['full_name', 'Your full name'], ['email', 'Email address to apply from'], ['cv_link', 'Link to your CV']],
  form: [['full_name', 'Your full name'], ['email', 'Email address'], ['phone', 'Phone number']],
};

export async function getAnswers(userKey) {
  return sql().query(`SELECT field_key, value, provenance, source_ref, updated_at FROM answers WHERE user_key=$1 ORDER BY field_key`, [userKey]);
}

export async function upsertAnswer({ userKey, fieldKey, value, provenance = 'user_typed', sourceRef = null }) {
  if (!value || !String(value).trim()) throw new Error('value required');
  if (!['user_typed', 'profile', 'resume'].includes(provenance)) throw new Error('bad provenance');
  const rows = await sql().query(
    `INSERT INTO answers (user_key, field_key, value, provenance, source_ref)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (user_key, field_key) DO UPDATE SET value=EXCLUDED.value, provenance=EXCLUDED.provenance,
       source_ref=EXCLUDED.source_ref, updated_at=now()
     RETURNING id, field_key, value, provenance`,
    [userKey, fieldKey, String(value).slice(0, 500), provenance, sourceRef]);
  // answering a field closes the matching open questions
  const closed = await sql().query(
    `UPDATE needs_you n SET resolved_at=now()
       FROM applications a
      WHERE n.application_id=a.id AND a.user_key=$1 AND n.field_key=$2 AND n.resolved_at IS NULL
      RETURNING n.id`, [userKey, fieldKey]);
  // When every open question for an application is answered, it is ready to submit again.
  if (closed.length) {
    const ready = await sql().query(
      `UPDATE applications a SET status='filled', updated_at=now()
        WHERE a.user_key=$1 AND a.status='needs_you'
          AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.application_id=a.id AND n.resolved_at IS NULL)
        RETURNING a.id, a.job_id`, [userKey]);
    for (const row of ready) {
      await sql().query(
        `INSERT INTO application_events (application_id, from_status, to_status, note, evidence)
         VALUES ($1,'needs_you','filled',$2,'answers_complete')`,
        [row.id, 'all questions answered']);
    }
    return { answer: rows[0], resolved: closed.length, ready: ready.map((r) => r.job_id) };
  }
  return { answer: rows[0], resolved: closed.length, ready: [] };
}

export async function listNeedsYou(userKey) {
  return sql().query(
    `SELECT n.id, n.field_key, n.question, n.created_at, a.job_id, a.status, j.title, j.company, j.url
       FROM needs_you n
       JOIN applications a ON a.id = n.application_id
       JOIN jobs j ON j.id = a.job_id
      WHERE a.user_key = $1 AND n.resolved_at IS NULL
      ORDER BY n.created_at DESC`, [userKey]);
}

// Pure rule used by the submit guard and by the tests.
export function missingFields(method, answerKeys) {
  const required = REQUIRED_FIELDS[method === 'email' ? 'email' : 'form'] || [];
  const have = new Set(answerKeys);
  return required.filter(([k]) => !have.has(k)).map(([field_key, question]) => ({ field_key, question }));
}

export async function requestSubmit({ jobId, userKey }) {
  const job = await sql().query(`SELECT apply_method FROM jobs WHERE id=$1`, [jobId]);
  if (!job.length) throw new Error('unknown job');
  const method = job[0].apply_method === 'email' ? 'email' : 'form';
  const answers = await getAnswers(userKey);
  const missing = missingFields(method, answers.map((a) => a.field_key));
  if (missing.length) {
    await setApplicationStatus({ jobId, userKey, status: 'needs_you', note: 'missing: ' + missing.map((m) => m.field_key).join(', '), evidence: 'form_requirements', channel: method });
    for (const { field_key: k, question: q } of missing) {
      await sql().query(
        `INSERT INTO needs_you (application_id, field_key, question)
         SELECT a.id, $2, $3 FROM applications a
          WHERE a.job_id=$1 AND a.user_key=$4
            AND NOT EXISTS (SELECT 1 FROM needs_you n WHERE n.application_id=a.id AND n.field_key=$2 AND n.resolved_at IS NULL)`,
        [jobId, k, q, userKey]);
    }
    return { status: 'needs_you', missing };
  }
  const out = await setApplicationStatus({ jobId, userKey, status: 'submitted', evidence: 'answers_complete', channel: method });
  return { status: 'submitted', ...out };
}

export async function statusCounts() {
  return sql().query(`SELECT status, count(*)::int AS n FROM applications GROUP BY status ORDER BY status`);
}

export async function recentRuns(limit = 20) {
  return sql().query(`SELECT started_at, took_ms, pulled, unique_jobs, stored, failed_sources, runner FROM collector_runs ORDER BY id DESC LIMIT $1`, [limit]);
}

export async function recordRun({ tookMs, pulled, unique, stored, failed, runner }) {
  await sql().query(
    `INSERT INTO collector_runs (took_ms, pulled, unique_jobs, stored, failed_sources, runner) VALUES ($1,$2,$3,$4,$5,$6)`,
    [tookMs, pulled, unique, stored, failed, runner]);
}
