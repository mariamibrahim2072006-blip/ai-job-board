import { listSources, jobCounts, statusCounts, recentRuns } from '../lib/store.js';
import { hasDb } from '../lib/db.js';
import { currentUser } from '../lib/auth.js';

// Public health + (for a signed-in user) the admin view of the pipeline.
// GET /api/status        -> health
// GET /api/status?admin=1 -> + per-source history, recent runs, applications by status, alerts
export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  try {
    const [sources, counts] = await Promise.all([listSources(), jobCounts()]);
    const failing = sources.filter((s) => s.consecutive_failures > 0 || s.last_error);
    const body = { ok: failing.length === 0, counts, sources, alerts: failing.map((s) => ({ source: s.name, failures: s.consecutive_failures, last_error: s.last_error })) };
    if (req.query && req.query.admin === '1') {
      const user = await currentUser(req);
      if (!user) { res.status(401).json({ error: 'sign in required' }); return; }
      const [byStatus, runs] = await Promise.all([statusCounts(), recentRuns(20)]);
      body.applications_by_status = byStatus;
      body.runs = runs;
      body.users = null;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(body);
  } catch (err) {
    res.status(500).json({ error: String((err && err.message) || err) });
  }
}
