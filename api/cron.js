import { ingest } from '../lib/collect.js';
import { listJobs, recordRun } from '../lib/store.js';
import { hasDb } from '../lib/db.js';
import { sendTelegram, telegramConfig } from '../lib/telegram.js';
import { digestFrom } from './refresh.js';

// One scheduled pass: collect -> store -> push digest.
export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  const secret = process.env.CRON_SECRET || '';
  if (secret) {
    const given = (req.query && req.query.secret) || req.headers['x-cron-secret'];
    if (given !== secret) { res.status(401).json({ error: 'unauthorized' }); return; }
  }
  try {
    const summary = await ingest();
    await recordRun({ tookMs: summary.took_ms, pulled: summary.pulled, unique: summary.unique, stored: summary.stored,
      failed: (summary.sources || []).filter((s) => !s.ok).map((s) => s.name), runner: 'api/cron' });
    const jobs = await listJobs({ limit: 80 });
    const emailJobs = jobs.filter((j) => j.apply_method === 'email').length;
    const cfg = telegramConfig();
    const out = { collect: summary, jobs: jobs.length, telegram: { configured: cfg.ready } };
    if (cfg.ready) out.telegram.sent = await sendTelegram(digestFrom(jobs, { top: 8, boardUrl: process.env.BOARD_URL || '', emailJobs }));
    res.status(200).json(out);
  } catch (err) {
    res.status(500).json({ error: 'cron failed', detail: String((err && err.message) || err) });
  }
}
