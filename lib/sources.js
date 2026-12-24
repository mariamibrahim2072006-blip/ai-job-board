// Live job sources. All three are public JSON APIs that permit third-party use;
// Remotive asks that listings link back to the job page and name Remotive as the source.
const UA = {
  'User-Agent': 'ai-job-board/1.0 (job aggregation demo; contact: mariamibrahim2072006@gmail.com)',
  'Accept': 'application/json',
};

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function stripHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&([a-z#0-9]+);/gi, (m, e) => ENTITIES[e.toLowerCase()] ?? ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function getJson(url, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: UA, signal: ctrl.signal });
    if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

function iso(value) {
  if (!value) return null;
  if (typeof value === 'number') return new Date(value * 1000).toISOString();
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

// 1. Remotive — public API, ~thousands of remote jobs
export async function fetchRemotive(limit = 120) {
  const data = await getJson(`https://remotive.com/api/remote-jobs?limit=${limit}`);
  return (data.jobs || []).map((j) => ({
    source: 'Remotive',
    source_url: 'https://remotive.com',
    id: `remotive-${j.id}`,
    title: (j.title || '').trim(),
    company: (j.company_name || '').trim(),
    location: (j.candidate_required_location || 'Remote').trim(),
    remote: true,
    url: j.url,
    posted_at: iso(j.publication_date),
    description: stripHtml(j.description).slice(0, 6000),
    tags: (j.tags || []).slice(0, 15),
    employment: (j.job_type || '').replace(/_/g, ' '),
    salary: j.salary || '',
    category: j.category || '',
  }));
}

// 2. Arbeitnow — public job-board API (Europe-heavy, includes remote flags)
export async function fetchArbeitnow() {
  const data = await getJson('https://www.arbeitnow.com/api/job-board-api');
  return (data.data || []).map((j) => ({
    source: 'Arbeitnow',
    source_url: 'https://www.arbeitnow.com',
    id: `arbeitnow-${j.slug}`,
    title: (j.title || '').trim(),
    company: (j.company_name || '').trim(),
    location: `${j.remote ? 'Remote · ' : ''}${(j.location || 'Unspecified').trim()}`,
    remote: !!j.remote,
    url: j.url,
    posted_at: iso(j.created_at),
    description: stripHtml(j.description).slice(0, 6000),
    tags: (j.tags || []).slice(0, 15),
    employment: (j.job_types || []).join(', '),
    salary: '',
    category: '',
  }));
}

// 3. Jobicy — public remote-jobs API
export async function fetchJobicy(count = 100) {
  const data = await getJson(`https://jobicy.com/api/v2/remote-jobs?count=${count}`);
  return (data.jobs || []).map((j) => ({
    source: 'Jobicy',
    source_url: 'https://jobicy.com',
    id: `jobicy-${j.id}`,
    title: (j.jobTitle || '').trim(),
    company: (j.companyName || '').trim(),
    location: (j.jobGeo || 'Remote').trim(),
    remote: true,
    url: j.url,
    posted_at: iso(j.pubDate),
    description: stripHtml(j.jobDescription || j.jobExcerpt || '').slice(0, 6000),
    tags: [...(j.jobIndustry || []), ...(j.jobType || [])].slice(0, 15),
    employment: (j.jobType || []).join(', '),
    salary: j.annualSalaryMin ? `$${j.annualSalaryMin}–${j.annualSalaryMax || ''}` : '',
    category: (j.jobIndustry || [])[0] || '',
  }));
}


// 4. Himalayas — public jobs API (remote roles with location restrictions + seniority)
export async function fetchHimalayas(limit = 100) {
  const data = await getJson(`https://himalayas.app/jobs/api?limit=${limit}`);
  return (data.jobs || []).map((j) => ({
    source: 'Himalayas',
    source_url: 'https://himalayas.app',
    id: `himalayas-${j.guid || j.title}-${j.companySlug || ''}`,
    title: (j.title || '').trim(),
    company: (j.companyName || '').trim(),
    location: (j.locationRestrictions || []).join(', ') || 'Worldwide',
    remote: true,
    url: j.guid || j.applicationLink,
    posted_at: iso(j.pubDate),
    description: stripHtml(j.description || j.excerpt || '').slice(0, 6000),
    tags: [...(j.seniority || []), ...(j.parentCategories || []), ...(j.categories || []).slice(0, 4)].slice(0, 15),
    employment: j.employmentType || '',
    salary: j.minSalary ? `${j.currency || ''}${j.minSalary}–${j.maxSalary || ''}` : '',
    category: (j.parentCategories || [])[0] || '',
  }));
}

// 5. RemoteOK — public JSON API; attribution + link-back required by their terms.
export async function fetchRemoteOK() {
  const data = await getJson('https://remoteok.com/api');
  return (data || []).filter((j) => j && j.id && j.position).map((j) => ({
    source: 'RemoteOK',
    source_url: 'https://remoteok.com',
    id: `remoteok-${j.id}`,
    title: (j.position || '').trim(),
    company: (j.company || '').trim(),
    location: (j.location || 'Remote').trim(),
    remote: true,
    url: j.url || j.apply_url,
    posted_at: iso(j.date),
    description: stripHtml(j.description || '').slice(0, 6000),
    tags: (j.tags || []).slice(0, 15),
    employment: '',
    salary: j.salary_min ? `$${j.salary_min}–${j.salary_max || ''}` : '',
    category: '',
  }));
}

// 6. Working Nomads - public JSON feed of remote roles; each role carries the region it hires in.
export function mapWorkingNomads(data) {
  return (Array.isArray(data) ? data : []).filter((j) => j && j.title && j.url).map((j) => {
    const id = (String(j.url).match(/\/job\/go\/(\d+)/) || [])[1]
      || String(j.url).replace(/[^a-z0-9]+/gi, '-').slice(-40);
    return {
      source: 'WorkingNomads',
      source_url: 'https://www.workingnomads.com',
      id: `workingnomads-${id}`,
      title: String(j.title).trim(),
      company: String(j.company_name || '').trim(),
      location: String(j.location || 'Remote').trim(),
      remote: true,
      url: j.url,
      posted_at: iso(j.pub_date),
      description: stripHtml(j.description || '').slice(0, 6000),
      tags: String(j.tags || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 15),
      employment: '',
      salary: '',
      category: String(j.category_name || ''),
    };
  });
}

export async function fetchWorkingNomads() {
  return mapWorkingNomads(await getJson('https://www.workingnomads.com/api/exposed_jobs/'));
}

// 7. We Work Remotely - public RSS per category, and each item names its region and country.
function rssTag(item, tag) {
  const m = item.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!m) return '';
  return m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function mapWeWorkRemotely(xml) {
  const items = String(xml || '').match(/<item[\s\S]*?<\/item>/gi) || [];
  return items.map((item) => {
    const full = rssTag(item, 'title');
    const at = full.indexOf(':');
    const company = at > 0 ? full.slice(0, at).trim() : '';
    const title = at > 0 ? full.slice(at + 1).trim() : full;
    const region = rssTag(item, 'region');
    const country = rssTag(item, 'country');
    const link = rssTag(item, 'link') || rssTag(item, 'guid');
    return {
      source: 'WeWorkRemotely',
      source_url: 'https://weworkremotely.com',
      id: `wwr-${link.replace(/^https?:\/\/[^/]+\//, '').replace(/[?#].*$/, '').replace(/[^a-z0-9]+/gi, '-').slice(0, 80)}`,
      title,
      company,
      location: [region, country].filter(Boolean).join(' · ') || 'Remote',
      remote: true,
      url: link.split('?')[0],
      posted_at: iso(rssTag(item, 'pubDate')),
      description: stripHtml(rssTag(item, 'description')).slice(0, 6000),
      tags: [rssTag(item, 'category'), rssTag(item, 'type'), ...rssTag(item, 'skills').split(',')]
        .map((t) => t.trim()).filter(Boolean).slice(0, 15),
      employment: rssTag(item, 'type'),
      salary: '',
      category: rssTag(item, 'category'),
    };
  }).filter((j) => j.title && j.url);
}

export async function fetchWeWorkRemotely() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch('https://weworkremotely.com/categories/remote-front-end-programming-jobs.rss', {
      headers: { ...UA, Accept: 'application/rss+xml, application/xml, text/xml' }, signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`weworkremotely -> HTTP ${res.status}`);
    return mapWeWorkRemotely(await res.text());
  } finally {
    clearTimeout(t);
  }
}

export const SOURCES = [
  { name: 'Remotive', run: fetchRemotive },
  { name: 'Arbeitnow', run: fetchArbeitnow },
  { name: 'Jobicy', run: fetchJobicy },
  { name: 'Himalayas', run: fetchHimalayas },
  { name: 'RemoteOK', run: fetchRemoteOK },
  { name: 'WorkingNomads', run: fetchWorkingNomads },
  { name: 'WeWorkRemotely', run: fetchWeWorkRemotely },
];
