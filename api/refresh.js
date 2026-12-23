import { collect, telegramDigest } from '../lib/collect.js';
import { sendTelegram, telegramConfig } from '../lib/telegram.js';

// Called by Vercel Cron (see vercel.json) and usable by hand:
//   GET /api/refresh?secret=...   -> rebuild the feed and push the digest to Telegram
export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET || '';
  if (secret) {
    const given = (req.query && req.query.secret) || req.headers['x-cron-secret'];
    if (given !== secret) { res.status(401).json({ error: 'unauthorized' }); return; }
  }
  try {
    const feed = await collect({ limit: 60 });
    const cfg = telegramConfig();
    const result = { generated_at: feed.generated_at, jobs: feed.jobs.length, sources: feed.sources, telegram: { configured: cfg.ready } };
    if (cfg.ready) {
      const text = telegramDigest(feed, { top: 8, boardUrl: process.env.BOARD_URL || '' });
      result.telegram.sent = await sendTelegram(text);
    }
    res.status(200).json(result);
  } catch (err) {
    res.status(502).json({ error: 'refresh failed', detail: String(err && err.message || err) });
  }
}
