import { listJobs, jobCounts, listSources } from '../lib/store.js';
import { hasDb } from '../lib/db.js';
import { ingest } from '../lib/collect.js';
import { egyptEligibility } from '../lib/rank.js';

// GET /api/jobs?limit=80&method=email&source=Remotive&q=react
// Reads the stored feed. If the table is still empty it runs one collector pass first.
export default async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ error: 'GET only' }); return; }
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  try {
    let counts = await jobCounts();
    if (counts.total === 0 || req.query.refresh === '1') {
      await ingest();
      counts = await jobCounts();
    }
    const jobs = await listJobs({
      limit: Math.min(Number(req.query.limit) || 80, 200),
      method: req.query.method || '',
      source: req.query.source || '',
      q: req.query.q || '',
      minScore: Number(req.query.minScore) || 0,
    });
    const sources = await listSources();
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.status(200).json({
      generated_at: new Date().toISOString(),
      total_unique: counts.total,
      total_pulled: counts.total,
      email_jobs: counts.email,
      sources: sources.map((s) => ({ name: s.name, ok: !s.last_error, count: s.jobs_last_run, last_ok_at: s.last_ok_at, last_error: s.last_error, failures: s.consecutive_failures })),
      jobs: jobs.map((j) => ({
        id: j.id, title: j.title, company: j.company, location: j.location, remote: j.remote, url: j.url,
        posted_at: j.posted_at, source: j.source, sources: j.sources, tags: j.tags, employment: j.employment,
        salary: j.salary, score: j.score, matched: j.matched, seniority: j.seniority,
        method: j.apply_method, email: j.apply_email, ats: j.ats,
        eligibility: egyptEligibility({ location: j.location }),
      })),
    });
  } catch (err) {
    res.status(500).json({ error: 'read failed', detail: String((err && err.message) || err) });
  }
}
