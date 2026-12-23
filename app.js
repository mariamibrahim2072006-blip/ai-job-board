const state = { feed: null, jobs: [], apps: new Map(), needs: [], user: null, q: '', source: '', method: '', sort: 'score', onlyApplied: false, statusFilter: '', transitions: {} };

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const ago = (iso) => {
  if (!iso) return 'date unknown';
  const d = new Date(iso); if (isNaN(d)) return 'date unknown';
  const h = (Date.now() - d.getTime()) / 3600000;
  if (h < 1) return 'just now';
  if (h < 24) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
};
const STATUS_LABEL = { discovered: 'seen', queued: 'queued', needs_you: 'needs you', filled: 'filled', submitted: 'submitted', acknowledged: 'acknowledged', interview: 'interview', rejected: 'rejected' };

async function api(path, opts) {
  const res = await fetch(path, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
  return body;
}

async function loadFeed() {
  return api('/api/jobs?limit=120');
}

async function loadNeeds() {
  const data = await api('/api/profile');
  state.needs = data.needs_you || [];
}

async function loadApplications() {
  const data = await api('/api/applications');
  state.apps = new Map((data.applications || []).map((a) => [a.job_id, a]));
  state.transitions = data.transitions || {};
}

async function submitApplication(job) {
  const jobId = job.id;
  const isTestTenant = job.ats === 'test-ats';
  const out = isTestTenant
    ? await api('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id: jobId }),
      }).catch((err) => ({ status: 'error', detail: err.message }))
    : await api('/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id: jobId, action: 'submit' }),
      });
  await loadApplications();
  await loadNeeds();
  render();
  if (out.submitted) {
    alert('Real submission accepted by the test tenant. Confirmation: ' + out.confirmation_id);
  } else if (out.status === 'needs_you' || out.reason === 'needs_you') {
    document.getElementById('needs-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } else if (out.reason) {
    alert(out.detail && out.detail.message ? out.detail.message : (out.detail || out.reason));
  }
}

async function answerField(item, value, host) {
  if (!value.trim()) return;
  await api('/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ field_key: item.field_key, value, provenance: 'user_typed', source_ref: 'dashboard' }),
  });
  await loadNeeds();
  render();
}

function renderApps() {
  const list = $('apps-list');
  list.replaceChildren();
  const rows = [...state.apps.values()];
  $('apps-count').textContent = rows.length;
  if (!rows.length) { list.append(el('p', 'muted', 'No applications tracked yet. Use "Submit application" or "track as…" on a job.')); return; }
  rows.slice(0, 8).forEach((a) => {
    const row = el('div', 'app-row');
    row.append(el('div', 't', a.title || a.job_id));
    const s = el('div', 's ' + a.status, STATUS_LABEL[a.status] || a.status);
    row.append(s);
    list.append(row);
  });
}

function renderNeeds() {
  const list = $('needs-list');
  list.replaceChildren();
  $('needs-count').textContent = state.needs.length;
  if (!state.needs.length) {
    list.append(el('p', 'muted', 'Nothing waiting on you.'));
    return;
  }
  state.needs.forEach((item) => {
    const box = el('div', 'need');
    box.append(el('div', 'q', item.question));
    box.append(el('div', 'jobline', `${item.title} · ${item.company || ''}`));
    const input = el('input');
    input.placeholder = item.field_key === 'cv_link' ? 'https://…' : 'type your answer';
    const btn = el('button', null, 'Save answer');
    btn.type = 'button';
    btn.addEventListener('click', () => answerField(item, input.value, box));
    box.append(input, btn);
    list.append(box);
  });
}

async function setStatus(jobId, status) {
  await api('/api/applications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_id: jobId, status, evidence: 'dashboard' }),
  });
  await loadApplications();
  render();
}

async function showHistory(jobId, host) {
  const data = await api(`/api/applications?job_id=${encodeURIComponent(jobId)}`);
  const list = el('div', 'history');
  if (!data.history || !data.history.length) list.append(el('div', 'hitem', 'no status history yet'));
  (data.history || []).forEach((h) => {
    const row = el('div', 'hitem');
    row.append(el('b', null, `${h.from_status || 'new'} → ${h.to_status}`));
    row.append(el('span', null, ' · ' + new Date(h.created_at).toLocaleString() + (h.evidence ? ' · ' + h.evidence : '')));
    list.append(row);
  });
  host.replaceChildren(list);
}

function renderStats() {
  const f = state.feed;
  $('s-jobs').textContent = f.jobs.length;
  $('s-unique').textContent = f.total_unique ?? f.jobs.length;
  $('s-sources').textContent = f.sources.filter((s) => s.ok).length + '/' + f.sources.length;
  $('s-applied').textContent = state.apps.size;
  $('s-email').textContent = f.email_jobs ?? f.jobs.filter((j) => j.method === 'email').length;
  $('updated').textContent = 'updated ' + ago(f.generated_at);
  $('status-dot').className = 'dot ' + (f.sources.some((s) => s.ok) ? 'ok' : 'bad');
  const row = $('sources-row'); row.replaceChildren();
  for (const s of f.sources) {
    const chip = el('span', 'chip ' + (s.ok ? 'ok' : 'bad'));
    chip.textContent = s.ok ? `${s.name} · ${s.count}` : `${s.name} · ${s.failures || 1} fail`;
    chip.title = s.last_error || (s.last_ok_at ? 'last ok ' + new Date(s.last_ok_at).toLocaleString() : '');
    row.append(chip);
  }
  const sel = $('source'); const cur = sel.value;
  sel.replaceChildren(new Option('All sources', ''));
  [...new Set(state.feed.jobs.flatMap((j) => j.sources || [j.source]))].sort().forEach((n) => sel.append(new Option(n, n)));
  sel.value = cur;
}

function visibleJobs() {
  const q = state.q.toLowerCase().trim();
  let list = state.jobs.filter((j) => {
    if (state.source && !(j.sources || [j.source]).includes(state.source)) return false;
    if (state.method && j.method !== state.method) return false;
    if (state.onlyApplied && !state.apps.has(j.id)) return false;
    if (state.statusFilter && (state.apps.get(j.id) || {}).status !== state.statusFilter) return false;
    if (!q) return true;
    return `${j.title} ${j.company} ${j.location} ${(j.tags || []).join(' ')} ${(j.matched || []).join(' ')}`.toLowerCase().includes(q);
  });
  if (state.sort === 'new') list = [...list].sort((a, b) => (b.posted_at || '').localeCompare(a.posted_at || ''));
  return list;
}

function jobCard(job) {
  const app = state.apps.get(job.id);
  const card = el('article', 'job' + (app ? ' applied' : ''));

  const head = el('div', 'job-head');
  const left = el('div');
  const h3 = el('h3');
  const a = el('a', null, job.title || 'Untitled role');
  a.href = job.url; a.target = '_blank'; a.rel = 'noopener nofollow';
  h3.append(a); left.append(h3);
  const meta = el('div', 'job-meta');
  [job.company || 'Unknown company', '·', job.location || 'Remote', '·', ago(job.posted_at)].forEach((t) => meta.append(el('span', null, t)));
  left.append(meta);
  const score = el('div', 'score');
  score.append(el('b', null, String(job.score)));
  score.append(el('span', null, 'match'));
  head.append(left, score);
  card.append(head);

  const badges = el('div', 'badges');
  if (app) badges.append(el('span', 'badge status ' + app.status, STATUS_LABEL[app.status] || app.status));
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
    route.append(el('span', 'badge email', 'apply by email'), document.createTextNode(' '), el('b', null, job.email || ''));
  } else if (job.method === 'form') {
    route.append(el('span', 'badge form', 'application form'), document.createTextNode(' '), el('b', null, job.ats || 'on the job page'));
  } else {
    route.append(el('span', 'badge', 'open listing'));
  }
  foot.append(route);

  const actions = el('div', 'row-actions');
  const applyBtn = el('a', 'mini', job.method === 'email' ? 'Email CV' : 'Apply');
  applyBtn.href = job.method === 'email' ? `mailto:${job.email}?subject=${encodeURIComponent('Application: ' + job.title)}` : job.url;
  if (job.method !== 'email') { applyBtn.target = '_blank'; applyBtn.rel = 'noopener nofollow'; }
  actions.append(applyBtn);

  const next = app ? (state.transitions[app.status] || []) : ['submitted', 'queued'];
  if (next.length) {
    const sel = el('select', 'mini status-select');
    sel.append(new Option(app ? 'move to…' : 'track as…', ''));
    next.forEach((s) => sel.append(new Option(STATUS_LABEL[s] || s, s)));
    sel.addEventListener('change', async (e) => {
      if (!e.target.value) return;
      sel.disabled = true;
      try { await setStatus(job.id, e.target.value); } catch (err) { sel.disabled = false; alert(err.message); }
    });
    actions.append(sel);
  }
  const submitBtn = el('button', 'mini submit', job.ats === 'test-ats' ? 'Submit to test ATS' : 'Submit application');
  submitBtn.type = 'button';
  submitBtn.addEventListener('click', async () => {
    submitBtn.disabled = true;
    try { await submitApplication(job); } catch (err) { submitBtn.disabled = false; alert(err.message); }
  });
  actions.append(submitBtn);
  const tailorBtn = el('button', 'mini', 'Tailor CV');
  tailorBtn.type = 'button';
  tailorBtn.addEventListener('click', () => tailorFor(job.id));
  actions.append(tailorBtn);
  const histBtn = el('button', 'mini', 'history');
  histBtn.type = 'button';
  histBtn.addEventListener('click', () => showHistory(job.id, card));
  actions.append(histBtn);
  foot.append(actions);
  card.append(foot);
  return card;
}

function buildDigest() {
  const top = visibleJobs().slice(0, 8);
  const live = state.feed.sources.filter((s) => s.ok).length;
  const lines = ['وظائف جديدة النهاردة — AI Job Board',
    `${state.feed.jobs.length} وظيفة متطابقة من ${live} مصادر`, ''];
  top.forEach((j, i) => {
    const route = j.method === 'email' ? `apply by email: ${j.email}` : (j.method === 'form' ? 'application form' : 'open listing');
    lines.push(`${i + 1}. ${j.title}`);
    lines.push(`   ${j.company || '—'} · ${j.location || 'Remote'} · match ${j.score}`);
    lines.push(`   ${route} · ${j.url}`);
    lines.push('');
  });
  return lines.join('\n');
}

function render() {
  renderStats();
  renderNeeds();
  renderApps();
  const list = visibleJobs();
  const box = $('jobs'); box.replaceChildren();
  list.slice(0, 60).forEach((j) => box.append(jobCard(j)));
  $('empty').hidden = list.length > 0;
  $('digest').textContent = state.feed ? buildDigest() : '—';
}

function renderAuth(message) {
  const box = $('auth');
  box.hidden = false;
  $('app-main').hidden = true;
  if (message) $('auth-msg').textContent = message;
  $('auth-msg').hidden = !message;
}

async function boot() {
  try {
    const who = await api('/api/auth');
    state.user = who.user;
    if (!state.user) { $('signout').hidden = true; $('who').hidden = true; renderAuth(); return; }
    $('signout').hidden = false; $('who').hidden = false;
    $('auth').hidden = true;
    $('app-main').hidden = false;
    $('who').textContent = state.user.email;
    state.feed = await loadFeed();
    state.jobs = state.feed.jobs || [];
    await loadApplications();
    await loadNeeds();
    render();
  } catch (err) {
    if (String(err.message).includes('sign in')) { renderAuth(); return; }
    $('status-dot').className = 'dot bad';
    $('updated').textContent = 'feed unavailable';
    $('jobs').replaceChildren(el('p', 'empty', 'Could not load the feed: ' + err.message));
  }
}

async function authAction(action) {
  const email = $('auth-email').value.trim();
  const password = $('auth-password').value;
  const name = $('auth-name').value.trim();
  $('auth-msg').hidden = true;
  try {
    await api('/api/auth', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, email, password, name }),
    });
    location.reload();
  } catch (err) {
    $('auth-msg').textContent = err.message;
    $('auth-msg').hidden = false;
  }
}

// ---- profile & CV ----
function showProfile() {
  $('profile-panel').hidden = false;
  $('app-main').hidden = true;
  $('profile-panel').scrollIntoView({ block: 'start' });
}

async function loadProfileFields() {
  const data = await api('/api/profile');
  const box = $('profile-fields');
  box.replaceChildren();
  (data.answers || []).forEach((a) => {
    box.append(el('div', 'k', a.field_key));
    box.append(el('div', 'v', a.value.length > 300 ? a.value.slice(0, 300) + '…' : a.value));
  });
  if (!(data.answers || []).length) box.append(el('div', 'k', 'nothing stored yet'));
}

async function parseCv() {
  const text = $('cv-text').value.trim();
  if (!text) { $('cv-msg').textContent = 'Paste the CV text or choose a file first.'; return; }
  $('cv-msg').textContent = 'Parsing…';
  try {
    const out = await api('/api/profile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cv_text: text }),
    });
    $('cv-msg').textContent = 'Parsed and stored: ' + (out.stored || []).join(', ');
    await loadProfileFields();
  } catch (err) { $('cv-msg').textContent = err.message; }
}

async function tailorFor(jobId) {
  showProfile();
  $('tailor-out').hidden = false;
  $('tailor-title').textContent = 'Tailored documents — building…';
  try {
    const out = await api('/api/profile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'tailor', job_id: jobId }),
    });
    $('tailor-title').textContent = `Tailored for ${out.job.title}${out.job.company ? ' — ' + out.job.company : ''}`;
    $('tailor-cv').textContent = out.cv_text;
    $('tailor-letter').textContent = out.cover_letter;
    const trace = $('tailor-trace'); trace.replaceChildren();
    (out.trace || []).forEach((t) => {
      const row = el('div');
      row.append(el('span', 'src', t.source + ': '));
      row.append(document.createTextNode(t.line.slice(0, 120)));
      trace.append(row);
    });
    if ((out.missing || []).length) {
      const warn = el('div', 'auth-msg', 'Missing from your profile, so left out: ' + out.missing.join(', '));
      trace.append(warn);
    }
  } catch (err) { $('tailor-title').textContent = 'Could not build documents: ' + err.message; }
}

$('profile-btn').addEventListener('click', () => {
  const showing = !$('profile-panel').hidden;
  $('profile-panel').hidden = showing;
  $('app-main').hidden = !showing;
  if (!showing) loadProfileFields();
});
$('profile-close').addEventListener('click', () => { $('profile-panel').hidden = true; $('app-main').hidden = false; });
$('cv-parse').addEventListener('click', parseCv);
$('cv-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  $('cv-text').value = await file.text();
});

$('auth-login').addEventListener('click', () => authAction('login'));
$('auth-signup').addEventListener('click', () => authAction('signup'));
$('signout').addEventListener('click', async () => {
  await api('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) });
  location.reload();
});

$('q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
$('source').addEventListener('change', (e) => { state.source = e.target.value; render(); });
$('method').addEventListener('change', (e) => { state.method = e.target.value; render(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
$('statusFilter').addEventListener('change', (e) => { state.statusFilter = e.target.value; render(); });
$('onlyApplied').addEventListener('change', (e) => { state.onlyApplied = e.target.checked; render(); });
$('refresh').addEventListener('click', async (e) => { e.target.disabled = true; e.target.textContent = 'Refreshing…'; await boot(); e.target.disabled = false; e.target.textContent = 'Refresh'; });
$('copy').addEventListener('click', async () => {
  const btn = $('copy');
  try { await navigator.clipboard.writeText(buildDigest()); btn.textContent = 'Copied ✓'; } catch { btn.textContent = 'Copy failed'; }
  setTimeout(() => { btn.textContent = 'Copy digest text'; }, 1600);
});

boot();
