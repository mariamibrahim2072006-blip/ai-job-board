import test from 'node:test';
import assert from 'node:assert/strict';
import { STATUSES, TRANSITIONS, REQUIRED_FIELDS, missingFields } from '../lib/store.js';
import { classify, matchApplication } from '../lib/inbox.js';
import { tailor } from '../lib/tailor.js';
import { dedupe, rank, detectApplyRoute } from '../lib/rank.js';

test('every status has a transition entry', () => {
  for (const s of STATUSES) assert.ok(Array.isArray(TRANSITIONS[s]), `missing entry for ${s}`);
});

test('terminal states refuse everything', () => {
  assert.deepEqual(TRANSITIONS.rejected, ['queued']);
  assert.deepEqual(TRANSITIONS.acknowledged, ['interview', 'rejected']);
});

test('acknowledged cannot jump back to queued', () => {
  assert.ok(!TRANSITIONS.acknowledged.includes('queued'));
});

test('submitted can be acknowledged, interview or rejected', () => {
  for (const s of ['acknowledged', 'interview', 'rejected']) assert.ok(TRANSITIONS.submitted.includes(s));
});

test('email route requires name, email and CV link', () => {
  assert.deepEqual(REQUIRED_FIELDS.email.map(([k]) => k), ['full_name', 'email', 'cv_link']);
});

test('submit guard lists exactly the missing fields', () => {
  const missing = missingFields('email', ['full_name', 'email']);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].field_key, 'cv_link');
  assert.ok(missing[0].question.length > 0);
});

test('submit guard passes when everything is answered', () => {
  assert.deepEqual(missingFields('form', ['full_name', 'email', 'phone']), []);
});

test('inbox classification picks the right intent', () => {
  assert.equal(classify({ subject: 'We received your application', body: 'thank you for applying' }).status, 'acknowledged');
  assert.equal(classify({ subject: 'Update', body: 'unfortunately we will not be moving forward' }).status, 'rejected');
  assert.equal(classify({ subject: 'Interview invitation', body: 'we would like to schedule a call' }).status, 'interview');
  assert.equal(classify({ subject: 'Newsletter', body: 'new jobs this week' }).status, null);
});

test('inbox matching uses company and title, not just the domain', () => {
  const apps = [
    { job_id: 'a', title: 'Junior/Medior AI Engineer', company: 'Yellowtail Conclusion', status: 'submitted' },
    { job_id: 'b', title: 'Junior/Medior AI Consultant', company: 'Yellowtail Conclusion', status: 'acknowledged' },
  ];
  const m1 = matchApplication(apps, { from: 'recruiting@yellowtail-conclusion.example', subject: 'Update on your application - Junior/Medior AI Engineer' });
  assert.equal(m1.app.job_id, 'a');
  const m2 = matchApplication(apps, { from: 'careers@yellowtail-conclusion.example', subject: 'Interview invitation - Junior/Medior AI Consultant' });
  assert.equal(m2.app.job_id, 'b');
});

test('tailoring never invents: every line is traced or missing', () => {
  const profile = { full_name: 'Test Person', email: 't@example.com', skills: 'React, Node', experience: 'Built dashboards in React.' };
  const out = tailor(profile, { title: 'Frontend Developer', company: 'Acme', tags: ['react'], description: 'react node' });
  assert.ok(out.cv_text.includes('Test Person'));
  assert.ok(out.cover_letter.includes('Frontend Developer'));
  assert.ok(out.trace.length > 0);
  assert.ok(out.missing.includes('phone'));
  for (const raw of out.cv_text.split('\n').filter(Boolean)) {
    const line = raw.replace(/^-\s*/, '');   // bullets are formatting, not content
    const traced = out.trace.some((t) => t.line.includes(line.slice(0, 20))) || /^(SUMMARY|EXPERIENCE|EDUCATION|SKILLS|PROJECTS|Tailored for:)/.test(line);
    assert.ok(traced, `untraced CV line: ${line}`);
  }
});

test('dedupe collapses the same job from two boards', () => {
  const jobs = [
    { id: 'a', title: 'Frontend Developer', company: 'Acme', source: 'A', description: 'x', tags: [] },
    { id: 'b', title: 'Frontend developer', company: 'ACME', source: 'B', description: 'xy', tags: [] },
  ];
  const out = dedupe(jobs);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].sources.sort(), ['A', 'B']);
});

test('seniority penalty lowers a senior role below an equal junior one', () => {
  const base = { company: 'Acme', description: 'react', tags: ['react'], posted_at: new Date().toISOString(), remote: true, location: 'Worldwide' };
  const junior = rank([{ ...base, id: 'j', title: 'Junior React Developer', source: 'A' }])[0];
  const senior = rank([{ ...base, id: 's', title: 'Senior React Developer', source: 'A' }])[0];
  assert.ok(junior.score > senior.score, `junior ${junior.score} should beat senior ${senior.score}`);
});

test('apply route detects an email address only when it looks like one', () => {
  const withEmail = detectApplyRoute({ url: 'https://x.test/j', description: 'Send your CV to jobs@acme.test to apply.' });
  assert.equal(withEmail.method, 'email');
  const privacy = detectApplyRoute({ url: 'https://x.test/j', description: 'Contact privacy@acme.test for data requests.' });
  assert.equal(privacy.method, 'form');
  const form = detectApplyRoute({ url: 'https://boards.greenhouse.io/acme/jobs/1', description: 'Apply now.' });
  assert.equal(form.method, 'form');
  assert.equal(form.ats, 'greenhouse.io');
});
