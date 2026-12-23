import { neon } from '@neondatabase/serverless';
import { readFileSync } from 'node:fs';
import os from 'node:os';

const url = readFileSync(os.homedir() + '/.neon_jobs', 'utf8').trim();
const sql = neon(url);

const DEMO_EMAIL = 'demo@ai-job-board.local';
const users = await sql`SELECT id, email FROM users WHERE email = ${DEMO_EMAIL}`;
if (!users.length) { console.log('demo user missing'); process.exit(1); }
const userKey = 'u' + users[0].id;
console.log('demo user', userKey);

const fields = {
  full_name: 'Demo Candidate',
  email: 'demo@ai-job-board.local',
  phone: '+20 100 000 0000',
  links: 'github.com/demo-candidate · linkedin.com/in/demo-candidate',
  summary: 'Frontend developer with two years of React and TypeScript experience, focused on accessible, fast interfaces.',
  experience: 'Frontend Developer, Example Studio (2024-2026): built React dashboards and cut page load time by 40%.\nJunior Developer, Sample Agency (2023-2024): maintained a CSS design system used by four teams.',
  education: 'BSc Computer Science, Example University, 2023.',
  skills: 'JavaScript, TypeScript, React, Next.js, CSS, accessibility, testing.',
  projects: 'Job board aggregator (Node, Postgres): 500 jobs deduped and ranked.',
};
for (const [k, v] of Object.entries(fields)) {
  await sql`INSERT INTO answers (user_key, field_key, value, provenance, source_ref)
            VALUES (${userKey}, ${k}, ${v}, 'user_typed', 'demo-seed')
            ON CONFLICT (user_key, field_key)
            DO UPDATE SET value = EXCLUDED.value, provenance = EXCLUDED.provenance, source_ref = EXCLUDED.source_ref, updated_at = now()`;
}
console.log('profile answers replaced:', Object.keys(fields).length);

// one needs_you application so the queue is visible in the demo
const picked = await sql`
  SELECT j.id, j.title, j.company FROM jobs j
  WHERE NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id AND a.user_key = ${userKey})
    AND j.apply_method = 'form'
  ORDER BY j.score DESC LIMIT 1`;
if (!picked.length) { console.log('no free job to seed'); process.exit(0); }
const job = picked[0];
const existing = await sql`SELECT id FROM applications WHERE job_id = ${job.id} AND user_key = ${userKey}`;
let appId;
if (existing.length) {
  appId = existing[0].id;
} else {
  const rows = await sql`INSERT INTO applications (job_id, user_key, status, channel, last_evidence)
    VALUES (${job.id}, ${userKey}, 'needs_you', 'form', 'demo seed: two fields only the candidate can answer')
    RETURNING id`;
  appId = rows[0].id;
}
await sql`INSERT INTO application_events (application_id, from_status, to_status, note, evidence)
  VALUES (${appId}, 'queued', 'needs_you', 'submit requested, two answers missing', 'demo_seed')`;
const qs = [
  ['notice_period', 'What is your notice period, and when could you start?'],
  ['salary_expectation', 'What annual salary range are you looking for?'],
];
for (const [key, question] of qs) {
  const dup = await sql`SELECT id FROM needs_you WHERE application_id = ${appId} AND field_key = ${key} AND resolved_at IS NULL`;
  if (!dup.length) await sql`INSERT INTO needs_you (application_id, field_key, question) VALUES (${appId}, ${key}, ${question})`;
}
console.log('needs_you app:', job.id, job.title, 'questions:', qs.length);

const state = await sql`SELECT a.status, count(*)::int AS n FROM applications a WHERE a.user_key = ${userKey} GROUP BY a.status ORDER BY a.status`;
console.log('applications by status:', JSON.stringify(state));
const open = await sql`SELECT count(*)::int AS n FROM needs_you WHERE resolved_at IS NULL`;
console.log('open questions:', open[0].n);
