import { setApplicationStatus, listApplications, applicationHistory, requestSubmit, STATUSES, TRANSITIONS } from '../lib/store.js';
import { hasDb } from '../lib/db.js';

// GET  /api/applications?user_key=...            -> every application for that user
// GET  /api/applications?user_key=...&job_id=... -> that job's status history
// POST /api/applications {job_id,user_key,status,note,evidence,channel}
export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  try {
    if (req.method === 'GET') {
      const userKey = String((req.query && req.query.user_key) || '').slice(0, 80);
      if (!userKey) { res.status(400).json({ error: 'user_key required' }); return; }
      if (req.query.job_id) {
        res.status(200).json({ history: await applicationHistory(userKey, String(req.query.job_id)) });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ applications: await listApplications(userKey), statuses: STATUSES, transitions: TRANSITIONS });
      return;
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const userKey = String(body.user_key || '').slice(0, 80);
      if (body.action === 'submit') {
        if (!userKey || !body.job_id) { res.status(400).json({ error: 'user_key and job_id are required' }); return; }
        res.status(200).json(await requestSubmit({ jobId: String(body.job_id), userKey }));
        return;
      }
      if (!userKey || !body.job_id || !body.status) { res.status(400).json({ error: 'user_key, job_id and status are required' }); return; }
      const out = await setApplicationStatus({
        jobId: String(body.job_id), userKey, status: String(body.status),
        note: body.note ? String(body.note).slice(0, 500) : null,
        evidence: body.evidence ? String(body.evidence).slice(0, 500) : 'manual',
        channel: body.channel ? String(body.channel) : null,
      });
      res.status(200).json(out);
      return;
    }
    res.status(405).json({ error: 'GET or POST only' });
  } catch (err) {
    res.status(400).json({ error: String((err && err.message) || err) });
  }
}
