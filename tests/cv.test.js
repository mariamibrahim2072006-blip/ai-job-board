// CV file parsing: PDF, DOCX and plain text must all reach the same profile fields, and a file
// the parser cannot read must be refused rather than guessed at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractText } from '../lib/cvfile.js';
import { parseCv, missingFields } from '../lib/tailor.js';

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));

test('a PDF CV is read into text', async () => {
  const out = await extractText(fixture('cv-sample.pdf'), 'cv-sample.pdf');
  assert.equal(out.kind, 'pdf');
  assert.match(out.text, /Sample Candidate/);
  assert.match(out.text, /sample\.candidate@example\.com/);
  assert.match(out.text, /experience/i);
});

test('a DOCX CV is read into text', async () => {
  const out = await extractText(fixture('cv-sample.docx'), 'cv-sample.docx');
  assert.equal(out.kind, 'docx');
  assert.match(out.text, /Sample Candidate/);
  assert.match(out.text, /Example Studio/);
});

test('a plain text CV is read as-is', async () => {
  const out = await extractText(fixture('cv-sample.md'), 'cv-sample.md');
  assert.equal(out.kind, 'text');
  assert.match(out.text, /## Experience/);
});

test('PDF, DOCX and text CVs produce the same profile fields', async () => {
  const results = [];
  for (const name of ['cv-sample.pdf', 'cv-sample.docx', 'cv-sample.md']) {
    const { text } = await extractText(fixture(name), name);
    results.push(parseCv(text));
  }
  for (const parsed of results) {
    assert.equal(parsed.full_name, 'Sample Candidate');
    assert.equal(parsed.email, 'sample.candidate@example.com');
    assert.match(parsed.phone, /\+20 100 123 4567/);
    assert.match(parsed.links, /linkedin\.com\/in\/sample-candidate/);
    assert.match(parsed.experience, /Example Studio/);
    assert.match(parsed.experience, /load time by 40%/);
    assert.match(parsed.education, /Example University/);
    assert.match(parsed.skills, /TypeScript/);
    assert.match(parsed.projects, /Job board aggregator/);
    assert.deepEqual(missingFields(parsed), []);
  }
});

test('sections with bullets and dates survive parsing', () => {
  const parsed = parseCv([
    'Sample Candidate',
    'sample@example.com',
    'EXPERIENCE',
    'Frontend Developer — Example Studio',
    'Jan 2024 – Present',
    '• Built dashboards',
    '• Cut load time',
    'SKILLS',
    'React, TypeScript',
  ].join('\n'));
  assert.match(parsed.experience, /Frontend Developer/);
  assert.match(parsed.experience, /Jan 2024/);
  assert.match(parsed.experience, /Built dashboards/);
  assert.match(parsed.skills, /React, TypeScript/);
});

test('fields the CV does not contain are reported, not invented', () => {
  const parsed = parseCv('Sample Candidate\nsample@example.com\n');
  const missing = missingFields(parsed);
  assert.ok(missing.includes('phone'));
  assert.ok(missing.includes('experience'));
  assert.ok(missing.includes('education'));
  assert.ok(missing.includes('skills'));
  assert.equal(parsed.experience, undefined);
});

test('a file type we cannot read is refused with a plain reason', async () => {
  await assert.rejects(() => extractText(Buffer.from('x'), 'cv.rtf'), /Unsupported file type/);
  await assert.rejects(() => extractText(Buffer.from('x'), 'cv.doc'), /not supported/);
  await assert.rejects(() => extractText(Buffer.alloc(0), 'cv.pdf'), /empty/);
});
