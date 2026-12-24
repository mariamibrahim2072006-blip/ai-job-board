const state = { feed: null, jobs: [], apps: new Map(), needs: [], user: null, q: '', source: '', method: '', sort: 'score', onlyApplied: false, statusFilter: '', transitions: {} };

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const ago = (iso) => {
  const ar = window.I18N && window.I18N.lang === 'ar';
  if (!iso) return ar ? 'تاريخ غير معروف' : 'date unknown';
  const d = new Date(iso); if (isNaN(d)) return ar ? 'تاريخ غير معروف' : 'date unknown';
  const h = (Date.now() - d.getTime()) / 3600000;
  if (h < 1) return ar ? 'الآن' : 'just now';
  if (h < 24) return ar ? `قبل ${Math.round(h)} ساعة` : `${Math.round(h)}h ago`;
  return ar ? `قبل ${Math.round(h / 24)} يوم` : `${Math.round(h / 24)}d ago`;
};
const t = (k, v) => (window.I18N ? window.I18N.t(k, v) : k);
const SL = (s) => t('state.' + s);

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
    alert(t('alert.submitted', { id: out.confirmation_id }));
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
  if (!rows.length) { list.append(el('p', 'muted', t('apps.empty'))); return; }
  rows.slice(0, 8).forEach((a) => {
    const row = el('div', 'app-row');
    row.append(el('div', 't', a.title || a.job_id));
    const s = el('div', 's ' + a.status, SL(a.status));
    row.append(s);
    list.append(row);
  });
}

function renderNeeds() {
  const list = $('needs-list');
  list.replaceChildren();
  $('needs-count').textContent = state.needs.length;
  if (!state.needs.length) {
    list.append(el('p', 'muted', t('needs.empty')));
    return;
  }
  state.needs.forEach((item) => {
    const box = el('div', 'need');
    box.append(el('div', 'q', item.question));
    box.append(el('div', 'jobline', `${item.title} · ${item.company || ''}`));
    const input = el('input');
    input.placeholder = item.field_key === 'cv_link' ? 'https://…' : t('needs.placeholder');
    const btn = el('button', null, t('needs.save'));
    btn.type = 'button';
    btn.addEventListener('click', () => answerField(item, input.value, box));
    const draft = el('button', null, t('ai.draft'));
    draft.type = 'button';
    draft.className = 'draft';
    draft.addEventListener('click', () => draftAnswer(item, input));
    box.append(input, btn, draft);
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
  $('updated').textContent = t('status.updated', { ago: ago(f.generated_at) });
  $('status-dot').className = 'dot ' + (f.sources.some((s) => s.ok) ? 'ok' : 'bad');
  const row = $('sources-row'); row.replaceChildren();
  for (const s of f.sources) {
    const chip = el('span', 'chip ' + (s.ok ? 'ok' : 'bad'));
    chip.textContent = s.ok ? `${s.name} · ${s.count}` : `${s.name} · ${s.failures || 1} fail`;
    chip.title = s.last_error || (s.last_ok_at ? 'last ok ' + new Date(s.last_ok_at).toLocaleString() : '');
    row.append(chip);
  }
  const sel = $('source'); const cur = sel.value;
  sel.replaceChildren(new Option(t('filter.allSources'), ''));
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
  const a = el('a', null, job.title || t('job.untitled'));
  a.href = job.url; a.target = '_blank'; a.rel = 'noopener nofollow';
  h3.append(a); left.append(h3);
  const meta = el('div', 'job-meta');
  [job.company || t('job.unknownCompany'), '·', job.location || t('job.remote'), '·', ago(job.posted_at)].forEach((part) => meta.append(el('span', null, part)));
  left.append(meta);
  const score = el('div', 'score');
  score.append(el('b', null, String(job.score)));
  score.append(el('span', null, t('job.match')));
  head.append(left, score);
  card.append(head);

  const badges = el('div', 'badges');
  if (app) badges.append(el('span', 'badge status ' + app.status, SL(app.status)));
  if (job.seniority === 'junior') badges.append(el('span', 'badge junior', 'junior / entry'));
  if (job.eligibility === 'yes') badges.append(el('span', 'badge egypt', t('job.egyptYes')));
  if (job.eligibility === 'no') badges.append(el('span', 'badge locked', t('job.egyptNo')));
  if (job.seniority === 'senior') badges.append(el('span', 'badge senior', 'senior level'));
  for (const src of job.sources || [job.source]) badges.append(el('span', 'badge src', src));
  if (job.employment) badges.append(el('span', 'badge', job.employment));
  if (job.salary) badges.append(el('span', 'badge', job.salary));
  for (const kw of (job.matched || []).slice(0, 4)) badges.append(el('span', 'badge', kw));
  card.append(badges);

  const foot = el('div', 'job-foot');
  const route = el('div', 'apply');
  if (job.method === 'email') {
    route.append(el('span', 'badge email', t('job.applyByEmail')), document.createTextNode(' '), el('b', null, job.email || ''));
  } else if (job.method === 'form') {
    route.append(el('span', 'badge form', t('job.applicationForm')), document.createTextNode(' '), el('b', null, job.ats || t('job.onJobPage')));
  } else {
    route.append(el('span', 'badge', t('job.openListing')));
  }
  foot.append(route);

  const actions = el('div', 'row-actions');
  const applyBtn = el('a', 'mini', job.method === 'email' ? t('job.emailCv') : t('job.apply'));
  applyBtn.href = job.method === 'email' ? `mailto:${job.email}?subject=${encodeURIComponent('Application: ' + job.title)}` : job.url;
  if (job.method !== 'email') { applyBtn.target = '_blank'; applyBtn.rel = 'noopener nofollow'; }
  actions.append(applyBtn);

  const next = app ? (state.transitions[app.status] || []) : ['submitted', 'queued'];
  if (next.length) {
    const sel = el('select', 'mini status-select');
    sel.append(new Option(t('job.moveTo'), ''));
    next.forEach((s) => sel.append(new Option(SL(s), s)));
    sel.addEventListener('change', async (e) => {
      if (!e.target.value) return;
      sel.disabled = true;
      try { await setStatus(job.id, e.target.value); } catch (err) { sel.disabled = false; alert(err.message); }
    });
    actions.append(sel);
  }
  const submitBtn = el('button', 'mini submit', job.ats === 'test-ats' ? t('job.submitTest') : t('job.submit'));
  submitBtn.type = 'button';
  submitBtn.addEventListener('click', async () => {
    submitBtn.disabled = true;
    try { await submitApplication(job); } catch (err) { submitBtn.disabled = false; alert(err.message); }
  });
  actions.append(submitBtn);
  const tailorBtn = el('button', 'mini', t('job.tailor'));
  tailorBtn.type = 'button';
  tailorBtn.addEventListener('click', () => tailorFor(job.id));
  actions.append(tailorBtn);
  const explainBtn = el('button', 'mini', t('ai.explain'));
  explainBtn.type = 'button';
  explainBtn.addEventListener('click', () => explainMatch(job, card));
  actions.append(explainBtn);
  const histBtn = el('button', 'mini', t('job.history'));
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
  const ar = window.I18N && window.I18N.lang === 'ar';
  const lines = ['AI Job Board — ' + (ar ? 'وظائف جديدة' : 'new jobs'),
    t('digest.line', { jobs: state.feed.jobs.length, sources: live }), ''];
  top.forEach((j, i) => {
    const route = j.method === 'email' ? t('digest.applyEmail', { email: j.email })
      : (j.method === 'form' ? t('digest.formRoute') : t('digest.listingRoute'));
    lines.push(`${i + 1}. ${j.title}`);
    lines.push(`   ${j.company || t('common.dash')} · ${j.location || t('job.remote')} · ${t('digest.match', { score: j.score })}`);
    lines.push(`   ${route} · ${j.url}`);
    lines.push('');
  });
  return lines.join('\n');
}


// ---- assistant -----------------------------------------------------------
state.ai = { configured: false, sends: [] };

async function aiCall(kind, payload = {}) {
  return api('/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'ai', kind, lang: (window.I18N && window.I18N.lang) || 'en', ...payload }),
  });
}

function renderAssistant() {
  const stateLine = $('ai-state');
  const box = $('ai-ask');
  const sends = $('ai-sends');
  if (!stateLine) return;
  if (state.ai.configured) {
    stateLine.textContent = t('ai.lead');
    box.hidden = false;
    sends.textContent = t('ai.sends', { fields: t('ai.pipelineSends') });
  } else {
    stateLine.textContent = t('ai.notConfigured');
    box.hidden = true;
    sends.textContent = '';
  }
}

function showAiAnswer(text) {
  const out = $('ai-answer');
  out.hidden = false;
  out.textContent = text;
}

async function askPipeline() {
  const q = $('ai-question').value.trim();
  if (!q) return;
  const btn = $('ai-send');
  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = t('ai.sending');
  try {
    const out = await aiCall('ask_pipeline', { question: q });
    showAiAnswer(out.text);
  } catch (err) {
    showAiAnswer(t('ai.error', { err: err.message }));
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

async function explainMatch(job, card) {
  let box = card.querySelector('.ai-answer');
  if (!box) { box = el('div', 'ai-answer'); card.append(box); }
  box.hidden = false;
  box.textContent = t('ai.sending');
  try {
    const out = await aiCall('explain_match', { job_id: job.id });
    box.textContent = out.text;
  } catch (err) {
    box.textContent = t('ai.error', { err: err.message });
  }
}

async function draftAnswer(item, input) {
  input.placeholder = t('ai.sending');
  try {
    const out = await aiCall('draft_answer', { question: item.question, job_id: item.job_id });
    input.value = out.text;
    input.placeholder = t('needs.placeholder');
  } catch (err) {
    input.placeholder = t('ai.error', { err: err.message });
  }
}

function renderSteps() {
  const box = $('steps');
  if (!box) return;
  box.replaceChildren();
  ['how.pull', 'how.normalize', 'how.dedupe', 'how.rank', 'how.route', 'how.deliver'].forEach((key) => {
    const li = document.createElement('li');
    li.textContent = t(key);
    box.append(li);
  });
}

// the language toggle calls this so nothing built in script keeps the old language
window.rerenderForLang = () => { renderSteps(); renderAssistant(); if (state.user) render(); };

function render() {
  renderStats();
  renderNeeds();
  renderApps();
  renderSteps();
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
  // signed out: the workspace controls have nothing to act on, so they step out of the way
  ['admin-link', 'profile-btn', 'signout', 'refresh', 'updated', 'status-dot', 'who'].forEach((id) => {
    const node = $(id);
    if (node) node.hidden = true;
  });
  if (message) $('auth-msg').textContent = message;
  $('auth-msg').hidden = !message;
}

async function boot() {
  try {
    const who = await api('/api/auth');
    state.user = who.user;
    if (!state.user) { $('signout').hidden = true; $('who').hidden = true; renderAuth(); return; }
    $('signout').hidden = false; $('who').hidden = false;
    ['admin-link', 'profile-btn', 'refresh', 'updated', 'status-dot'].forEach((id) => { const node = $(id); if (node) node.hidden = false; });
    $('auth').hidden = true;
    $('app-main').hidden = false;
    $('who').textContent = state.user.email;
    state.feed = await loadFeed();
    state.jobs = state.feed.jobs || [];
    await loadApplications();
    await loadNeeds();
    await loadProfileFields();
    render();
  } catch (err) {
    if (String(err.message).includes('sign in')) { renderAuth(); return; }
    $('status-dot').className = 'dot bad';
    $('updated').textContent = t('status.unavailable');
    $('jobs').replaceChildren(el('p', 'empty', t('empty.feed', { err: err.message })));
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
  state.ai = { configured: !!(data.ai && data.ai.configured), sends: [] };
  renderAssistant();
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
  if (!text) { $('cv-msg').textContent = t('profile.needText'); return; }
  $('cv-msg').textContent = t('profile.parsing');
  try {
    const out = await api('/api/profile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cv_text: text }),
    });
    $('cv-msg').textContent = t('profile.parsed', { fields: (out.stored || []).join(', ') });
    await loadProfileFields();
  } catch (err) { $('cv-msg').textContent = err.message; }
}

async function tailorFor(jobId) {
  showProfile();
  $('tailor-out').hidden = false;
  $('tailor-title').textContent = t('profile.building');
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
      const warn = el('div', 'auth-msg', t('profile.missing', { fields: out.missing.join(', ') }));
      trace.append(warn);
    }
  } catch (err) { $('tailor-title').textContent = t('profile.failed', { err: err.message }); }
}

$('profile-btn').addEventListener('click', () => {
  const showing = !$('profile-panel').hidden;
  $('profile-panel').hidden = showing;
  $('app-main').hidden = !showing;
  if (!showing) loadProfileFields();
});
$('profile-close').addEventListener('click', () => { $('profile-panel').hidden = true; $('app-main').hidden = false; });
$('cv-parse').addEventListener('click', parseCv);
const toBase64 = async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(binary);
};

$('cv-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const name = (file.name || '').toLowerCase();
  const isBinary = !/\.(txt|md|markdown)$/.test(name);
  if (!isBinary) { $('cv-text').value = await file.text(); $('cv-msg').textContent = ''; return; }
  $('cv-msg').textContent = t('profile.reading');
  try {
    const out = await api('/api/profile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_name: file.name, file_base64: await toBase64(file) }),
    });
    let msg = t('profile.fileRead', { kind: String(out.kind || '').toUpperCase(), chars: out.chars, fields: (out.stored || []).join(', ') || t('common.dash') });
    if (out.unread && out.unread.length) msg += ' ' + t('profile.fileUnread', { fields: out.unread.join(', ') });
    $('cv-msg').textContent = msg;
    showProfile();
  } catch (err) {
    $('cv-msg').textContent = t('profile.fileFailed', { err: err.message });
  }
});

$('auth-demo').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await api('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'demo' }) });
    await boot();
  } catch (err) {
    btn.disabled = false;
    $('auth-msg').hidden = false;
    $('auth-msg').textContent = t('auth.demoFailed', { err: err.message });
  }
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
$('refresh').addEventListener('click', async (e) => { e.target.disabled = true; e.target.textContent = t('nav.refreshing'); await $('ai-send').addEventListener('click', askPipeline);

boot(); e.target.disabled = false; e.target.textContent = t('nav.refresh'); });
$('copy').addEventListener('click', async () => {
  const btn = $('copy');
  try { await navigator.clipboard.writeText(buildDigest()); btn.textContent = t('digest.copied'); } catch { btn.textContent = t('digest.copyFailed'); }
  setTimeout(() => { btn.textContent = t('digest.copy'); }, 1600);
});

$('ai-send').addEventListener('click', askPipeline);

boot();
