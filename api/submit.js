import { sql, hasDb } from '../lib/db.js';
import { getAnswers, setApplicationStatus, requestSubmit } from '../lib/store.js';
import { requireUser } from '../lib/auth.js';

// The forms layer: one real end-to-end submit, only against the test tenant we control.
// POST {job_id, user_key}
export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const user = await requireUser(req, res);
  if (!user) return;
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const jobId = String(body.job_id || '');
    const userKey = user.userKey;
    if (!jobId) { res.status(400).json({ error: 'job_id is required' }); return; }

    const jobRows = await sql().query(`SELECT id, title, company, apply_method, ats, url FROM jobs WHERE id=$1`, [jobId]);
    if (!jobRows.length) { res.status(404).json({ error: 'unknown job' }); return; }
    const job = jobRows[0];

    // Only the tenant we own has a public endpoint we are allowed to post to.
    if (job.ats !== 'test-ats') {
      res.status(409).json({
        submitted: false,
        reason: 'no_public_endpoint',
        detail: `${job.ats || 'this site'} has no public apply API we are permitted to post to. Nothing was sent to the employer.`,
      });
      return;
    }

    const answers = await getAnswers(userKey);
    const map = Object.fromEntries(answers.map((a) => [a.field_key, a.value]));
    const required = ['full_name', 'email', 'phone'];
    const missing = required.filter((k) => !map[k]);
    if (missing.length) {
      const out = await requestSubmit({ jobId, userKey }); // opens the needs_you questions
      res.status(409).json({ submitted: false, reason: 'needs_you', missing: out.missing || missing.map((k) => ({ field_key: k })) });
      return;
    }

    const origin = req.headers['x-forwarded-proto'] && req.headers.host
      ? `${req.headers['x-forwarded-proto']}://${req.headers.host}`
      : 'https://ai-job-board-one.vercel.app';
    const payload = { job_id: jobId, user_key: userKey, full_name: map.full_name, email: map.email, phone: map.phone, cv_link: map.cv_link || '' };
    const r = await fetch(`${origin}/api/test-ats`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok || !out.ok) {
      res.status(502).json({ submitted: false, reason: 'tenant_rejected', detail: out });
      return;
    }

    await setApplicationStatus({ jobId, userKey, status: 'submitted', channel: 'form', evidence: `ats_confirmation:${out.confirmation_id}` });
    await setApplicationStatus({ jobId, userKey, status: 'acknowledged', channel: 'form', evidence: `ats_ack:${out.confirmation_id}` });
    res.status(200).json({ submitted: true, tenant: 'test-ats', confirmation_id: out.confirmation_id, received_at: out.received_at });
  } catch (err) {
    res.status(400).json({ error: String((err && err.message) || err) });
  }
}
