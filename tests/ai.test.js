// The assistant: what it sends, what it refuses to send, and that it never pretends to answer
// when no credential is configured. Everything here runs against fixtures, never her data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, ask, minimalProfile, aiConfig } from '../lib/ai.js';

const PROFILE = {
  full_name: 'Demo Candidate',
  email: 'demo@ai-job-board.local',
  phone: '+20 100 000 0000',
  links: 'github.com/demo-candidate',
  summary: 'Front-end developer with two years of React experience.',
  skills: 'JavaScript, TypeScript, React, CSS',
  experience: 'Frontend Developer at Example Studio, 2024-2026.',
  education: 'BSc Computer Science, Example University, 2023.',
  salary_expectation: 'Open to discussion.',
};

const JOB = {
  id: 'demo-1',
  title: 'Front-End Developer',
  company: 'Example Co',
  location: 'Anywhere in the World',
  tags: ['react', 'typescript'],
  seniority: 'junior',
  description: 'Build React interfaces.',
};

test('the profile sent to the provider drops contact details', () => {
  const small = minimalProfile(PROFILE);
  const text = JSON.stringify(small);
  assert.equal(text.includes('@'), false, 'no email address');
  assert.equal(text.includes('+20'), false, 'no phone number');
  assert.equal(text.includes('github.com'), false, 'no links');
  assert.equal(small.salary_expectation, undefined, 'salary expectation is not needed to explain a match');
  assert.match(small.skills, /React/);
});

test('explain_match names exactly what it sends', () => {
  const prompt = buildPrompt('explain_match', { profile: PROFILE, job: JOB, lang: 'en' });
  const sent = JSON.stringify(prompt.messages);
  assert.deepEqual(prompt.sends, ['job title, company, location, tags, seniority', 'profile summary, skills, experience, education']);
  assert.equal(sent.includes('demo@ai-job-board.local'), false);
  assert.equal(sent.includes('+20 100 000 0000'), false);
  assert.match(sent, /Front-End Developer/);
});

test('draft_answer carries the question and forbids inventing details', () => {
  const prompt = buildPrompt('draft_answer', {
    profile: PROFILE, job: JOB, question: 'What is your notice period?', lang: 'en',
  });
  const sent = JSON.stringify(prompt.messages);
  assert.match(sent, /notice period/);
  assert.match(sent, /without inventing details/);
  assert.deepEqual(prompt.sends, ['the question', 'job title and company', 'profile summary, skills, experience']);
});

test('ask_pipeline sends statuses only, not application text', () => {
  const prompt = buildPrompt('ask_pipeline', {
    lang: 'en',
    question: 'What is still waiting on me?',
    applications: [{ title: 'Front-End Developer', status: 'needs_you', last_evidence: 'secret evidence text' }],
  });
  const sent = JSON.stringify(prompt.messages);
  assert.match(sent, /needs_you/);
  assert.equal(sent.includes('secret evidence text'), false);
});

test('Arabic answers are asked for in Arabic', () => {
  const prompt = buildPrompt('explain_match', { profile: PROFILE, job: JOB, lang: 'ar' });
  assert.equal(prompt.lang, 'ar');
  assert.match(prompt.messages[0].content, /بالعربية/);
});

test('without a credential the assistant refuses instead of answering', async () => {
  await assert.rejects(
    () => ask('explain_match', { profile: PROFILE, job: JOB }, { config: { configured: false } }),
    (err) => err.code === 'assistant_not_configured',
  );
});

test('a configured assistant returns the provider answer and reports what was sent', async () => {
  const fakeFetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    assert.match(url, /\/chat\/completions$/);
    assert.equal(body.messages.length, 2);
    assert.equal(opts.headers.Authorization, 'Bearer test-key');
    return {
      ok: true,
      json: async () => ({ model: 'test-model', choices: [{ message: { content: 'You match on React and TypeScript.' } }] }),
    };
  };
  const out = await ask('explain_match', { profile: PROFILE, job: JOB }, {
    fetchImpl: fakeFetch,
    config: { configured: true, key: 'test-key', baseUrl: 'https://example.invalid/v1', model: 'test-model' },
  });
  assert.equal(out.text, 'You match on React and TypeScript.');
  assert.equal(out.model, 'test-model');
  assert.ok(out.sends.length > 0);
});

test('a provider error is surfaced, not swallowed', async () => {
  const failing = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid api key' } }) });
  await assert.rejects(
    () => ask('explain_match', { profile: PROFILE, job: JOB }, {
      fetchImpl: failing,
      config: { configured: true, key: 'bad', baseUrl: 'https://example.invalid/v1', model: 'm' },
    }),
    /invalid api key/,
  );
});

test('an unknown action is refused', () => {
  assert.throws(() => buildPrompt('do_something_else', {}), /unknown assistant action/);
});

test('the deployment reports whether the assistant is configured', () => {
  const cfg = aiConfig();
  assert.equal(typeof cfg.configured, 'boolean');
  assert.equal(typeof cfg.baseUrl, 'string');
});
