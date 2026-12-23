import { getAnswers, upsertAnswer, listNeedsYou } from '../lib/store.js';
import { parseCv, tailor } from '../lib/tailor.js';
import { sql } from '../lib/db.js';
import { hasDb } from '../lib/db.js';
import { requireUser } from '../lib/auth.js';

// One endpoint for everything the user tells us about themselves.
// GET  /api/profile            -> { answers, needs_you }
// POST /api/profile {field_key, value, provenance?}  -> save an answer
export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  const user = await requireUser(req, res);
  if (!user) return;
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const [answers, needs] = await Promise.all([getAnswers(user.userKey), listNeedsYou(user.userKey)]);
      res.status(200).json({ answers, needs_you: needs, count: needs.length });
      return;
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});

      if (body.action === 'tailor') {
        if (!body.job_id) { res.status(400).json({ error: 'job_id is required' }); return; }
        const jobRows = await sql().query('SELECT id, title, company, description, tags FROM jobs WHERE id=$1', [String(body.job_id)]);
        if (!jobRows.length) { res.status(404).json({ error: 'unknown job' }); return; }
        const answers = await getAnswers(user.userKey);
        const profile = Object.fromEntries(answers.map((a) => [a.field_key, a.value]));
        const out = tailor(profile, jobRows[0]);
        res.status(200).json({ job: { id: jobRows[0].id, title: jobRows[0].title, company: jobRows[0].company }, ...out });
        return;
      }

      if (body.cv_text) {
        const parsed = parseCv(body.cv_text);
        const stored = [];
        for (const [field, value] of Object.entries(parsed)) {
          if (!value || field === 'cv_text') continue;
          await upsertAnswer({ userKey: user.userKey, fieldKey: field, value, provenance: 'resume', sourceRef: 'cv' });
          stored.push(field);
        }
        res.status(200).json({ parsed: { ...parsed, cv_text: undefined }, stored });
        return;
      }

      if (!body.field_key || !body.value) { res.status(400).json({ error: 'field_key and value are required' }); return; }
      res.status(200).json(await upsertAnswer({
        userKey: user.userKey, fieldKey: String(body.field_key), value: body.value,
        provenance: body.provenance || 'user_typed', sourceRef: body.source_ref || null,
      }));
      return;
    }
    res.status(405).json({ error: 'GET or POST only' });
  } catch (err) {
    res.status(400).json({ error: String((err && err.message) || err) });
  }
}
