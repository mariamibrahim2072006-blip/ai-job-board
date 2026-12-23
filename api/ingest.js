import { upsertJobs, recordSourceHealth, fingerprint, recordRun } from '../lib/store.js';
import { hasDb } from '../lib/db.js';

// Normalized-jobs intake for the external (Python) collector.
// Body: { jobs: [...], sources: [{name, ok, count, error}] }
export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  const token = process.env.INGEST_TOKEN || '';
  if (token && req.headers['x-ingest-token'] !== token) { res.status(401).json({ error: 'unauthorized' }); return; }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const jobs = Array.isArray(body.jobs) ? body.jobs : [];
    if (!jobs.length) { res.status(400).json({ error: 'no jobs in body' }); return; }
    const mapped = jobs.map((j) => ({ ...j, fingerprint: j.fingerprint || fingerprint(j) }));
    const { upserted } = await upsertJobs(mapped);
    if (Array.isArray(body.sources) && body.sources.length) {
      await recordSourceHealth(body.sources);
      await recordRun({
        tookMs: body.took_ms || null, pulled: body.pulled || jobs.length, unique: body.unique || jobs.length,
        stored: upserted, failed: body.sources.filter((s) => !s.ok).map((s) => s.name), runner: body.runner || 'ingest',
      });
    }
    res.status(200).json({ received: jobs.length, stored: upserted });
  } catch (err) {
    res.status(500).json({ error: 'ingest failed', detail: String((err && err.message) || err) });
  }
}
