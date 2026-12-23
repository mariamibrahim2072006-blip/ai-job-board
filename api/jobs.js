import { collect } from '../lib/collect.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ error: 'GET only' }); return; }
  try {
    const feed = await collect({ limit: 60 });
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=900');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(200).json(feed);
  } catch (err) {
    res.status(502).json({ error: 'refresh failed', detail: String(err && err.message || err) });
  }
}
