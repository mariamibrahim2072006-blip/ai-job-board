import { ingest } from '../lib/collect.js';
import { hasDb } from '../lib/db.js';

// Collector run: pulls every source, ranks, writes to Postgres, records per-source health.
// Called by Vercel Cron (see vercel.json) and by hand.
export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  const secret = process.env.CRON_SECRET || '';
  if (secret) {
    const given = (req.query && req.query.secret) || req.headers['x-cron-secret'];
    if (given !== secret) { res.status(401).json({ error: 'unauthorized' }); return; }
  }
  try {
    const summary = await ingest();
    res.status(200).json(summary);
  } catch (err) {
    res.status(500).json({ error: 'collect failed', detail: String((err && err.message) || err) });
  }
}
