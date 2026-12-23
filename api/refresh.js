import { listJobs } from '../lib/store.js';
import { hasDb } from '../lib/db.js';
import { sendTelegram, telegramConfig } from '../lib/telegram.js';
import { escapeHtml } from '../lib/collect.js';

// Push the current top jobs to Telegram from what is stored in Postgres.
export function digestFrom(jobs, { top = 8, boardUrl = '', emailJobs = 0 } = {}) {
  const lines = ['<b>وظائف جديدة النهاردة</b> — AI Job Board',
    `${jobs.length} وظيفة متطابقة · ${emailJobs} منها عن طريق الإيميل · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, ''];
  jobs.slice(0, top).forEach((j, i) => {
    const route = j.apply_method === 'email' ? `apply by email: ${j.apply_email}` : (j.apply_method === 'form' ? 'application form' : 'open listing');
    lines.push(`${i + 1}. <b>${escapeHtml(j.title)}</b>`);
    lines.push(`   ${escapeHtml(j.company || '—')} · ${escapeHtml(j.location || 'Remote')} · match ${j.score}`);
    lines.push(`   ${escapeHtml(route)} · <a href="${escapeHtml(j.url)}">open job</a> · ${escapeHtml(j.source)}`);
    lines.push('');
  });
  if (boardUrl) lines.push(`<a href="${escapeHtml(boardUrl)}">كل الوظائف على اللوحة</a>`);
  return lines.join('\n').slice(0, 4000);
}

export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  const secret = process.env.CRON_SECRET || '';
  if (secret) {
    const given = (req.query && req.query.secret) || req.headers['x-cron-secret'];
    if (given !== secret) { res.status(401).json({ error: 'unauthorized' }); return; }
  }
  try {
    const jobs = await listJobs({ limit: 80 });
    const emailJobs = jobs.filter((j) => j.apply_method === 'email').length;
    const cfg = telegramConfig();
    const out = { jobs: jobs.length, telegram: { configured: cfg.ready } };
    if (cfg.ready) {
      out.telegram.sent = await sendTelegram(digestFrom(jobs, { top: 8, boardUrl: process.env.BOARD_URL || '', emailJobs }));
    }
    res.status(200).json(out);
  } catch (err) {
    res.status(500).json({ error: 'refresh failed', detail: String((err && err.message) || err) });
  }
}
