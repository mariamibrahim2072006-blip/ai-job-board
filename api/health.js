import { listSources, jobCounts } from '../lib/store.js';
import { hasDb } from '../lib/db.js';

export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  try {
    const [sources, counts] = await Promise.all([listSources(), jobCounts()]);
    res.status(200).json({ ok: sources.every((s) => !s.last_error), counts, sources });
  } catch (err) {
    res.status(500).json({ error: String((err && err.message) || err) });
  }
}
