// Dedupe, apply-route detection and match scoring.

// Default candidate profile: what Mariam / the demo client actually wants to see.
export const PROFILE = {
  keywords: {
    'frontend': 10, 'front-end': 10, 'front end': 10, 'react': 9, 'next.js': 7, 'javascript': 7,
    'typescript': 6, 'html': 3, 'css': 3, 'tailwind': 4, 'ui': 2, 'ux': 2,
    'ai': 5, 'machine learning': 6, 'llm': 6, 'prompt': 3, 'data annotation': 6, 'annotation': 5,
    'python': 5, 'automation': 6, 'n8n': 6, 'agent': 5, 'chatbot': 5,
    'junior': 6, 'entry level': 6, 'intern': 5, 'graduate': 4,
    'remote': 4, 'egypt': 8, 'mena': 6, 'middle east': 6, 'arabic': 7, 'cairo': 8, 'giza': 6,
  },
  // Hard filters: nothing here is dropped, but off-profile roles sink to the bottom.
  penalize: { 'senior': -10, 'staff': -12, 'principal': -12, 'director': -14, 'vp': -14, 'head of': -12,
              'lead': -8, 'manager': -6, 'architect': -6, '10+ years': -10, '8+ years': -8, '5+ years': -6,
              'sales': -6, 'recruiter': -8, 'nurse': -10, 'accountant': -8 },
};

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const ATS = ['greenhouse.io', 'lever.co', 'workable.com', 'ashbyhq.com', 'recruitee.com', 'smartrecruiters.com',
             'bamboohr.com', 'teamtailor.com', 'personio', 'jobvite.com', 'myworkdayjobs.com', 'icims.com'];

const BAD_LOCAL = /^(privacy|legal|dpo|gdpr|accessib\w*|support|help|press|media|security|abuse|unsubscribe|no-?reply|jobs-noreply|careers-noreply|info|contact|hello|sales)$/i;
const APPLY_NEAR = /(apply|application|send (us )?(your )?(cv|resume)|email (us )?(your )?(cv|resume)|to be considered|join our team|hiring)/i;

function emailCandidates(text) {
  const found = new Map();
  const re = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
  let m;
  while ((m = re.exec(text))) {
    const email = m[0].toLowerCase().replace(/[.,;)]+$/, '');
    const around = text.slice(Math.max(0, m.index - 140), m.index + 140);
    let weight = 0;
    if (APPLY_NEAR.test(around)) weight += 3;
    if (/(jobs?|careers?|recruit\w*|talent|hr|apply|hiring)@/.test(email)) weight += 3;
    if (BAD_LOCAL.test(email.split('@')[0])) weight -= 6;
    found.set(email, Math.max(found.get(email) ?? -99, weight));
  }
  return [...found.entries()].sort((a, b) => b[1] - a[1]);
}

export function detectApplyRoute(job) {
  const text = `${job.description || ''}`;
  const candidates = emailCandidates(text);
  const best = candidates[0];
  const url = (job.url || '').toLowerCase();
  const ats = ATS.find((a) => url.includes(a));
  // Only call it "apply by email" when the address actually looks like an application address.
  if (best && best[1] >= 3) return { method: 'email', email: best[0], note: 'Send your CV by email' };
  if (ats) return { method: 'form', ats, note: `Application form (${ats})` };
  if (job.url) return { method: 'form', note: 'Application form on the company / board page' };
  return { method: 'link', note: 'Open the listing' };
}

// Short or ambiguous keywords must match as whole words ('ai' must not match 'email').
const WORD_ONLY = new Set(['ai', 'ui', 'ux', 'css', 'html', 'agent', 'lead', 'vp', 'intern', 'graduate', 'sales']);
function has(text, kw) {
  if (WORD_ONLY.has(kw) || kw.length <= 3) return new RegExp(`(^|[^a-z])${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(text);
  return text.includes(kw);
}

export function scoreJob(job, profile = PROFILE) {
  const title = (job.title || '').toLowerCase();
  const tags = (job.tags || []).join(' ').toLowerCase();
  const desc = (job.description || '').toLowerCase().slice(0, 4000);
  let score = 0;
  const hits = [];
  for (const [kw, weight] of Object.entries(profile.keywords)) {
    let w = 0;
    if (has(title, kw)) w = weight * 3;
    else if (has(tags, kw)) w = weight * 2;
    else if (has(desc, kw)) w = weight;
    if (w) { score += w; hits.push(kw); }
  }
  for (const [kw, weight] of Object.entries(profile.penalize)) {
    if (has(title, kw)) score += weight;
  }
  if (job.posted_at) {
    const days = (Date.now() - new Date(job.posted_at).getTime()) / 86400000;
    if (days <= 2) score += 12;
    else if (days <= 7) score += 7;
    else if (days <= 14) score += 3;
    else if (days > 30) score -= 6;
  }
  const loc = (job.location || '').toLowerCase();
  const opensToHer = ['egypt', 'mena', 'middle east', 'africa', 'worldwide', 'anywhere', 'emea', 'global', 'remote'];
  const closesToHer = ['us only', 'usa only', 'united states', 'us-', 'canada only', 'europe only', 'eu only', 'uk only', 'germany', 'india'];
  if (opensToHer.some((k) => loc.includes(k))) score += 8;
  if (closesToHer.some((k) => loc.includes(k))) score -= 5;
  if (job.remote) score += 3;
  if (!job.company) score -= 3;
  // Fit, not just keywords: a senior/lead role is a stretch for a junior profile.
  const seniority = /(senior|lead|principal|staff|director|head of|vp)/.test(title) ? 'senior'
    : /(junior|entry|intern|graduate|trainee)/.test(title) ? 'junior'
    : /(mid|medior)/.test(title) ? 'mid' : 'unspecified';
  if (seniority === 'senior') score = Math.round(score * 0.55);
  if (seniority === 'junior') score = Math.round(score * 1.15);
  return { score: Math.max(0, Math.round(score)), matched: hits.slice(0, 8), seniority };
}

export function dedupe(jobs) {
  const seen = new Map();
  for (const job of jobs) {
    const key = `${(job.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '')}|${(job.company || '').toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
    const existing = seen.get(key);
    if (!existing) { seen.set(key, job); continue; }
    // Keep the richest copy but remember every source that carried it.
    const sources = new Set([...(existing.sources || [existing.source]), job.source]);
    const winner = (job.description || '').length > (existing.description || '').length ? job : existing;
    winner.sources = [...sources];
    seen.set(key, winner);
  }
  return [...seen.values()];
}

export function rank(jobs, profile = PROFILE) {
  const deduped = dedupe(jobs);
  const scored = deduped.map((job) => {
    const { score, matched, seniority } = scoreJob(job, profile);
    return { ...job, ...detectApplyRoute(job), score, matched, seniority };
  });
  scored.sort((a, b) => b.score - a.score || (b.posted_at || '').localeCompare(a.posted_at || ''));
  return scored;
}

// Egypt eligibility from the text a source gives us about where it hires. Deliberately
// conservative: "yes" only when the wording names Egypt, Africa or the Middle East / MENA, or
// says the role is open worldwide; "no" when it names a region that excludes Egypt; "unknown"
// otherwise, and the interface says unknown rather than promising something we cannot verify.
const EGYPT_YES = [/egypt/i, /mena/i, /middle east/i, /africa/i, /worldwide/i, /anywhere in the world/i, /any location/i];
const EGYPT_NO = [/united states|\bu\.s\.\b|usa only|us only|canada only|europe only|uk only|india only|latam only|philippines only|australia only/i];

export function egyptEligibility(job) {
  const text = [job && job.location, job && job.region, job && job.country]
    .filter(Boolean).join(' · ');
  if (!text.trim()) return 'unknown';
  if (EGYPT_YES.some((re) => re.test(text))) return 'yes';
  if (EGYPT_NO.some((re) => re.test(text))) return 'no';
  return 'unknown';
}
