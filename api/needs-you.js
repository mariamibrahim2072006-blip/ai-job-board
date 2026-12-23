import { listNeedsYou } from '../lib/store.js';
import { hasDb } from '../lib/db.js';

export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  try {
    const userKey = String((req.query && req.query.user_key) || '');
    if (!userKey) { res.status(400).json({ error: 'user_key required' }); return; }
    const items = await listNeedsYou(userKey);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ count: items.length, items });
  } catch (err) {
    res.status(400).json({ error: String((err && err.message) || err) });
  }
}
