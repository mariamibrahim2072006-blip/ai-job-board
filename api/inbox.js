import { readFileSync } from 'node:fs';
import { sql, hasDb } from '../lib/db.js';
import { requireUser } from '../lib/auth.js';
import { syncInbox } from '../lib/inbox.js';
import { setApplicationStatus } from '../lib/store.js';

// GET  /api/inbox              -> what the fixture mailbox would do (no writes)
// POST /api/inbox {apply:true} -> apply the classified transitions, with the email as evidence
// A real mailbox connector is gated behind INBOX_MODE + credentials, because it needs the user's account.
export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  const user = await requireUser(req, res);
  if (!user) return;
  try {
    if (process.env.INBOX_MODE === 'imap' && !process.env.IMAP_URL) {
      res.status(501).json({ error: 'imap mode selected but IMAP_URL is not configured', mode: 'imap' });
      return;
    }
    const fixture = JSON.parse(readFileSync(new URL('../fixtures/inbox.json', import.meta.url), 'utf8'));
    const apps = await sql().query(
      `SELECT a.job_id, a.user_key, a.status, j.title, j.company
         FROM applications a JOIN jobs j ON j.id = a.job_id
        WHERE a.user_key = $1`, [user.userKey]);
    const apply = req.method === 'POST' && (req.query.apply === '1' || (req.body && req.body.apply));
    const results = await syncInbox({
      emails: fixture, applications: apps, apply, setStatus: setApplicationStatus,
    });
    res.status(200).json({ mode: process.env.INBOX_MODE || 'fixture', applied: !!apply, count: results.length, results });
  } catch (err) {
    res.status(500).json({ error: String((err && err.message) || err) });
  }
}
