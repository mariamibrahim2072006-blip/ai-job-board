import { SOURCES, stripHtml } from './sources.js';
import { rank } from './rank.js';

// One refresh = pull every source in parallel, normalize, dedupe, score.
export async function collect({ limit = 60 } = {}) {
  const started = Date.now();
  const results = await Promise.allSettled(SOURCES.map((s) => s.run()));
  const jobs = [];
  const sources = [];
  results.forEach((r, i) => {
    const name = SOURCES[i].name;
    if (r.status === 'fulfilled') {
      jobs.push(...r.value);
      sources.push({ name, ok: true, count: r.value.length });
    } else {
      sources.push({ name, ok: false, count: 0, error: String(r.reason && r.reason.message || r.reason).slice(0, 200) });
    }
  });
  const allRanked = rank(jobs);
  const ranked = allRanked.slice(0, limit).map((j) => ({ ...j, description: (j.description || '').slice(0, 400) }));
  return {
    generated_at: new Date().toISOString(),
    took_ms: Date.now() - started,
    total_pulled: jobs.length,
    total_unique: allRanked.length,
    sources,
    jobs: ranked,
  };
}

export function escapeHtml(s = '') {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Telegram digest: real jobs, real links, Arabic header (client-facing).
export function telegramDigest(feed, { top = 8, boardUrl = '' } = {}) {
  const live = feed.sources.filter((s) => s.ok).length;
  const lines = [];
  lines.push('<b>وظائف جديدة النهاردة</b> — AI Job Board');
  lines.push(`${feed.jobs.length} وظيفة متطابقة من ${live} مصادر · ${new Date(feed.generated_at).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  lines.push('');
  feed.jobs.slice(0, top).forEach((j, i) => {
    const route = j.method === 'email' ? `apply by email: ${j.email}` : `${j.method === 'form' ? 'application form' : 'open listing'}`;
    lines.push(`${i + 1}. <b>${escapeHtml(j.title)}</b>`);
    lines.push(`   ${escapeHtml(j.company || '—')} · ${escapeHtml(j.location || 'Remote')} · match ${j.score}`);
    lines.push(`   ${escapeHtml(route)} · <a href="${escapeHtml(j.url)}">open job</a> · ${escapeHtml(j.source)}`);
    lines.push('');
  });
  if (boardUrl) lines.push(`<a href="${escapeHtml(boardUrl)}">كل الوظائف على اللوحة</a>`);
  return lines.join('\n').slice(0, 4000);
}


// Pull -> rank -> persist. Returns a summary; per-source health is stored too.
export async function ingest({ limit = 400 } = {}) {
  const { upsertJobs, recordSourceHealth, fingerprint } = await import('./store.js');
  const started = Date.now();
  const results = await Promise.allSettled(SOURCES.map((s) => s.run()));
  const jobs = [];
  const health = [];
  results.forEach((r, i) => {
    const name = SOURCES[i].name;
    if (r.status === 'fulfilled') { jobs.push(...r.value); health.push({ name, ok: true, count: r.value.length }); }
    else health.push({ name, ok: false, count: 0, error: String((r.reason && r.reason.message) || r.reason).slice(0, 300) });
  });
  const ranked = rank(jobs).slice(0, limit).map((j) => ({
    id: j.id, fingerprint: fingerprint(j), title: j.title, company: j.company, location: j.location,
    remote: j.remote, url: j.url, posted_at: j.posted_at, source: j.source, sources: j.sources || [j.source],
    tags: j.tags || [], employment: j.employment, salary: j.salary, description: j.description,
    score: j.score, matched: j.matched, seniority: j.seniority,
    apply_method: j.method, apply_email: j.email || null, ats: j.ats || null,
  }));
  const { upserted } = await upsertJobs(ranked);
  await recordSourceHealth(health);
  return { took_ms: Date.now() - started, pulled: jobs.length, unique: rank(jobs).length, stored: upserted, sources: health };
}
