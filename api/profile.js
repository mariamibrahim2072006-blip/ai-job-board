import { getAnswers, upsertAnswer, listNeedsYou, listApplications } from '../lib/store.js';
import { parseCv, tailor, missingFields } from '../lib/tailor.js';
import { extractText } from '../lib/cvfile.js';
import { ask, aiConfig } from '../lib/ai.js';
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
      res.status(200).json({ answers, needs_you: needs, count: needs.length, ai: { configured: aiConfig().configured } });
      return;
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});

      if (body.action === 'ai') {
        const kind = String(body.kind || '');
        const lang = body.lang === 'ar' ? 'ar' : 'en';
        if (!aiConfig().configured) {
          res.status(503).json({
            ok: false,
            error: 'assistant_not_configured',
            message: 'The assistant is not configured on this deployment. No data was sent anywhere.',
          });
          return;
        }
        const answers = await getAnswers(user.userKey);
        const profile = Object.fromEntries(answers.map((a) => [a.field_key, a.value]));
        let job = null;
        if (body.job_id) {
          const rows = await sql().query('SELECT id, title, company, location, tags, seniority FROM jobs WHERE id=$1', [String(body.job_id)]);
          job = rows[0] || null;
        }
        let applications = [];
        if (kind === 'ask_pipeline') applications = await listApplications(user.userKey);
        try {
          const out = await ask(kind, {
            lang, profile, job,
            question: body.question,
            cv_text: body.cv_text,
            cover_letter: body.cover_letter,
            applications,
          });
          res.status(200).json({ ok: true, text: out.text, sends: out.sends, model: out.model });
        } catch (err) {
          if (err.code === 'assistant_not_configured') {
            res.status(503).json({ ok: false, error: 'assistant_not_configured', message: 'The assistant is not configured on this deployment. No data was sent anywhere.' });
            return;
          }
          res.status(502).json({ ok: false, error: err.code || 'assistant_failed', message: String((err && err.message) || err) });
        }
        return;
      }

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

      if (body.file_name && body.file_base64) {
        const base64 = String(body.file_base64).replace(/^data:[^,]+,/, '');
        let extracted;
        try {
          extracted = await extractText(Buffer.from(base64, 'base64'), body.file_name);
        } catch (err) {
          res.status(400).json({ error: String((err && err.message) || err), read: false });
          return;
        }
        const parsed = parseCv(extracted.text);
        const stored = [];
        for (const [field, value] of Object.entries(parsed)) {
          if (!value || field === 'cv_text') continue;
          await upsertAnswer({ userKey: user.userKey, fieldKey: field, value, provenance: 'resume', sourceRef: body.file_name });
          stored.push(field);
        }
        res.status(200).json({
          read: true,
          kind: extracted.kind,
          chars: extracted.text.length,
          parsed: { ...parsed, cv_text: undefined },
          stored,
          unread: missingFields(parsed),
        });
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
