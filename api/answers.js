import { getAnswers, upsertAnswer } from '../lib/store.js';
import { hasDb } from '../lib/db.js';

// GET  /api/answers?user_key=...
// POST /api/answers {user_key, field_key, value, provenance?, source_ref?}
export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  try {
    if (req.method === 'GET') {
      const userKey = String((req.query && req.query.user_key) || '');
      if (!userKey) { res.status(400).json({ error: 'user_key required' }); return; }
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ answers: await getAnswers(userKey) });
      return;
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const userKey = String(body.user_key || '').slice(0, 80);
      if (!userKey || !body.field_key || !body.value) { res.status(400).json({ error: 'user_key, field_key and value are required' }); return; }
      res.status(200).json(await upsertAnswer({
        userKey, fieldKey: String(body.field_key), value: body.value,
        provenance: body.provenance || 'user_typed', sourceRef: body.source_ref || null,
      }));
      return;
    }
    res.status(405).json({ error: 'GET or POST only' });
  } catch (err) {
    res.status(400).json({ error: String((err && err.message) || err) });
  }
}
