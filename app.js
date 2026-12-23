const state = { feed: null, jobs: [], q: '', source: '', method: '', sort: 'score', onlyApplied: false };
const APPLIED_KEY = 'ai-job-board.applied.v1';
const applied = new Set(JSON.parse(localStorage.getItem(APPLIED_KEY) || '[]'));

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
};
const ago = (iso) => {
  if (!iso) return 'date unknown';
  const d = new Date(iso);
  if (isNaN(d)) return 'date unknown';
  const h = (Date.now() - d.getTime()) / 3600000;
  if (h < 1) return 'just now';
  if (h < 24) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
};

async function loadFeed(force) {
  const url = force ? `/api/jobs?t=${Date.now()}` : '/api/jobs';
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('api ' + res.status);
    return await res.json();
  } catch (err) {
    // Static hosts / opened from disk: fall back to the last committed snapshot.
    const res = await fetch('./jobs.json?t=' + Date.now());
    if (!res.ok) throw err;
    return await res.json();
  }
}

function renderStats() {
  const f = state.feed;
  $('s-jobs').textContent = f.jobs.length;
  $('s-unique').textContent = f.total_unique ?? f.jobs.length;
  $('s-sources').textContent = f.sources.filter((s) => s.ok).length + '/' + f.sources.length;
  $('s-applied').textContent = applied.size;
  $('s-email').textContent = f.jobs.filter((j) => j.method === 'email').length;
  $('updated').textContent = 'updated ' + ago(f.generated_at) + (f.took_ms ? ' · ' + f.took_ms + ' ms' : '');
  $('status-dot').className = 'dot ' + (f.sources.some((s) => s.ok) ? 'ok' : 'bad');

  const row = $('sources-row');
  row.replaceChildren();
  for (const s of f.sources) {
    const chip = el('span', 'chip ' + (s.ok ? 'ok' : 'bad'));
    chip.textContent = s.ok ? `${s.name} · ${s.count}` : `${s.name} · failed`;
    row.append(chip);
  }

  const sel = $('source');
  const current = sel.value;
  sel.replaceChildren(new Option('All sources', ''));
  const names = [...new Set(state.feed.jobs.flatMap((j) => j.sources || [j.source]))].sort();
  for (const n of names) sel.append(new Option(n, n));
  sel.value = current;
}

function visibleJobs() {
  const q = state.q.toLowerCase().trim();
  let list = state.jobs.filter((j) => {
    if (state.source && !(j.sources || [j.source]).includes(state.source)) return false;
    if (state.method && j.method !== state.method) return false;
    if (state.onlyApplied && !applied.has(j.id)) return false;
    if (!q) return true;
    return `${j.title} ${j.company} ${j.location} ${(j.tags || []).join(' ')} ${(j.matched || []).join(' ')}`.toLowerCase().includes(q);
  });
  if (state.sort === 'new') list = [...list].sort((a, b) => (b.posted_at || '').localeCompare(a.posted_at || ''));
  return list;
}

function jobCard(job) {
  const card = el('article', 'job' + (applied.has(job.id) ? ' applied' : ''));

  const head = el('div', 'job-head');
  const left = el('div');
  const h3 = el('h3');
  const a = el('a', null, job.title || 'Untitled role');
  a.href = job.url; a.target = '_blank'; a.rel = 'noopener nofollow';
  h3.append(a);
  left.append(h3);

  const meta = el('div', 'job-meta');
  meta.append(el('span', null, job.company || 'Unknown company'));
  meta.append(el('span', null, '·'));
  meta.append(el('span', null, job.location || 'Remote'));
  meta.append(el('span', null, '·'));
  meta.append(el('span', null, ago(job.posted_at)));
  left.append(meta);

  const score = el('div', 'score');
  score.append(el('b', null, String(job.score)));
  score.append(el('span', null, 'match'));
  head.append(left, score);
  card.append(head);

  const badges = el('div', 'badges');
  if (job.seniority === 'junior') badges.append(el('span', 'badge junior', 'junior / entry'));
  if (job.seniority === 'senior') badges.append(el('span', 'badge senior', 'senior level'));
  for (const src of job.sources || [job.source]) badges.append(el('span', 'badge src', src));
  if (job.employment) badges.append(el('span', 'badge', job.employment));
  if (job.salary) badges.append(el('span', 'badge', job.salary));
  for (const kw of (job.matched || []).slice(0, 4)) badges.append(el('span', 'badge', kw));
  card.append(badges);

  const foot = el('div', 'job-foot');
  const route = el('div', 'apply');
  if (job.method === 'email') {
    route.append(el('span', 'badge email', 'apply by email'));
    route.append(document.createTextNode(' '));
    route.append(el('b', null, job.email || ''));
  } else if (job.method === 'form') {
    route.append(el('span', 'badge form', 'application form'));
    route.append(document.createTextNode(' '));
    route.append(el('b', null, job.ats ? job.ats : 'on the job page'));
  } else {
    route.append(el('span', 'badge', 'open listing'));
  }
  foot.append(route);

  const actions = el('div', 'row-actions');
  const applyBtn = el('a', 'mini', job.method === 'email' ? 'Email CV' : 'Apply');
  applyBtn.href = job.method === 'email' ? `mailto:${job.email}?subject=${encodeURIComponent('Application: ' + job.title)}` : job.url;
  if (job.method !== 'email') { applyBtn.target = '_blank'; applyBtn.rel = 'noopener nofollow'; }
  const markBtn = el('button', 'mini' + (applied.has(job.id) ? ' on' : ''), applied.has(job.id) ? 'Applied ✓' : 'Mark applied');
  markBtn.type = 'button';
  markBtn.addEventListener('click', () => {
    if (applied.has(job.id)) applied.delete(job.id); else applied.add(job.id);
    localStorage.setItem(APPLIED_KEY, JSON.stringify([...applied]));
    render();
  });
  actions.append(applyBtn, markBtn);
  foot.append(actions);
  card.append(foot);
  return card;
}

function buildDigest() {
  const top = visibleJobs().slice(0, 8);
  const live = state.feed.sources.filter((s) => s.ok).length;
  const lines = ['وظائف جديدة النهاردة — AI Job Board',
    `${state.feed.jobs.length} وظيفة متطابقة من ${live} مصادر · ${new Date(state.feed.generated_at).toISOString().slice(0, 16).replace('T', ' ')} UTC`, ''];
  top.forEach((j, i) => {
    const route = j.method === 'email' ? `apply by email: ${j.email}` : `${j.method === 'form' ? 'application form' : 'open listing'}`;
    lines.push(`${i + 1}. ${j.title}`);
    lines.push(`   ${j.company || '—'} · ${j.location || 'Remote'} · match ${j.score}`);
    lines.push(`   ${route} · ${j.url}`);
    lines.push('');
  });
  return lines.join('\n');
}

function render() {
  renderStats();
  const list = visibleJobs();
  const box = $('jobs');
  box.replaceChildren();
  list.slice(0, 60).forEach((j) => box.append(jobCard(j)));
  $('empty').hidden = list.length > 0;
  $('s-applied').textContent = applied.size;
  $('digest').textContent = state.feed ? buildDigest() : '—';
}

async function boot(force) {
  try {
    state.feed = await loadFeed(force);
    state.jobs = state.feed.jobs || [];
    render();
  } catch (err) {
    $('status-dot').className = 'dot bad';
    $('updated').textContent = 'feed unavailable';
    $('jobs').replaceChildren(el('p', 'empty', 'Could not load the feed: ' + err.message));
  }
}

$('q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
$('source').addEventListener('change', (e) => { state.source = e.target.value; render(); });
$('method').addEventListener('change', (e) => { state.method = e.target.value; render(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
$('onlyApplied').addEventListener('change', (e) => { state.onlyApplied = e.target.checked; render(); });
$('refresh').addEventListener('click', async (e) => {
  e.target.disabled = true; e.target.textContent = 'Refreshing…';
  await boot(true);
  e.target.disabled = false; e.target.textContent = 'Refresh';
});
$('copy').addEventListener('click', async () => {
  const btn = $('copy');
  try { await navigator.clipboard.writeText(buildDigest()); btn.textContent = 'Copied ✓'; }
  catch { btn.textContent = 'Copy failed'; }
  setTimeout(() => { btn.textContent = 'Copy digest text'; }, 1600);
});

boot(false);
