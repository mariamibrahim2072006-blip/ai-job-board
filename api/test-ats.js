import { sql } from '../lib/db.js';
import { hasDb } from '../lib/db.js';

// A tiny applicant-tracking system we control, so the forms layer can be exercised
// end to end without sending anything to a real employer.
// GET  -> a real HTML application form
// POST -> accepts the form (JSON or urlencoded), validates, stores, returns a confirmation id
const REQUIRED = ['full_name', 'email', 'phone'];

function page(html) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Test ATS - application form</title>
<style>body{font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;background:#080d19;color:#e8eefc;padding:32px}
form{max-width:420px;background:#111a2c;border:1px solid #1f2b45;border-radius:14px;padding:20px}
label{display:block;font-size:12.5px;color:#8fa0bf;margin:10px 0 4px}
input{width:100%;background:#0a1220;border:1px solid #1f2b45;color:#e8eefc;border-radius:9px;padding:9px}
button{margin-top:16px;background:#2ee6a8;color:#04241b;border:0;border-radius:9px;padding:10px 16px;font-weight:700;cursor:pointer}
.ok{color:#9ff5d6}</style></head><body>${html}</body></html>`;
}

export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }

  if (req.method === 'GET') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(page(`
      <h1>Test ATS</h1>
      <p style="color:#8fa0bf">Controlled tenant for the AI Job Board forms layer. Submissions land in our own database.</p>
      <form method="post" action="/api/test-ats">
        <label>Full name</label><input name="full_name" required>
        <label>Email</label><input name="email" type="email" required>
        <label>Phone</label><input name="phone" required>
        <label>CV link</label><input name="cv_link">
        <input type="hidden" name="job_id" value="demo-test-ats">
        <button type="submit">Submit application</button>
      </form>`));
    return;
  }

  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') {
      const trimmed = body.trim();
      if (trimmed.startsWith('{')) { try { body = JSON.parse(trimmed); } catch { body = {}; } }
      else body = Object.fromEntries(new URLSearchParams(trimmed));
    }
    body = body || {};
    const missing = REQUIRED.filter((k) => !body[k]);
    if (missing.length) {
      res.status(400).json({ ok: false, error: 'missing required fields', missing });
      return;
    }
    const confirmation = 'TATS-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase();
    await sql().query(
      `INSERT INTO test_ats_submissions (confirmation_id, job_id, user_key, payload)
       VALUES ($1,$2,$3,$4)`,
      [confirmation, body.job_id || null, body.user_key || null, JSON.stringify(body)]);
    const wantsHtml = (req.headers.accept || '').includes('text/html');
    if (wantsHtml) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(200).send(page(`<h1 class="ok">Application received</h1>
        <p>Confirmation <b>${confirmation}</b></p>
        <p style="color:#8fa0bf">Stored in test_ats_submissions. This tenant is ours; no real employer was contacted.</p>`));
      return;
    }
    res.status(200).json({ ok: true, confirmation_id: confirmation, received_at: new Date().toISOString(), tenant: 'test-ats' });
    return;
  }

  res.status(405).json({ error: 'GET or POST only' });
}
