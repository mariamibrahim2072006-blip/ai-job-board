import { neon } from '@neondatabase/serverless';
import { readFileSync } from 'node:fs';
import os from 'node:os';

// Re-seeds the public demo account with placeholder data only.
// Safe to re-run: it replaces the profile answers and puts the five example applications back
// into a fixed set of states so the dashboard always shows the whole status machine.
const url = readFileSync(os.homedir() + '/.neon_jobs', 'utf8').trim();
const sql = neon(url);

const DEMO_EMAIL = 'demo@ai-job-board.local';
const users = await sql`SELECT id, email FROM users WHERE email = ${DEMO_EMAIL}`;
if (!users.length) { console.log('demo user missing - sign up through the UI first'); process.exit(1); }
const userKey = 'u' + users[0].id;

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
  notice_period: 'One month notice; could start within four weeks.',
  salary_expectation: 'Open to discussion, targeting 250,000-320,000 EGP a year.',
};
for (const [k, v] of Object.entries(fields)) {
  await sql`INSERT INTO answers (user_key, field_key, value, provenance, source_ref)
            VALUES (${userKey}, ${k}, ${v}, 'user_typed', 'demo-seed')
            ON CONFLICT (user_key, field_key)
            DO UPDATE SET value = EXCLUDED.value, provenance = EXCLUDED.provenance, source_ref = EXCLUDED.source_ref, updated_at = now()`;
}
console.log('profile answers:', Object.keys(fields).length);

// five example applications, one per interesting state
const plan = [
  ['remotive-2091165', 'submitted', 'application form sent'],
  ['arbeitnow-junior-medior-ai-consultant-naarden-125682', 'interview', 'employer invited to interview'],
  ['arbeitnow-junior-medior-ai-engineer-naarden-219280', 'rejected', 'employer declined'],
  ['demo-test-ats', 'acknowledged', 'test tenant confirmed receipt'],
  ['arbeitnow-junior-ai-consultant-naarden-151560', 'needs_you', 'two answers only the candidate can give'],
];
for (const [jobId, status, note] of plan) {
  const job = await sql`SELECT id, title FROM jobs WHERE id = ${jobId}`;
  if (!job.length) { console.log('job missing, skipped:', jobId); continue; }
  const existing = await sql`SELECT id, status FROM applications WHERE job_id = ${jobId} AND user_key = ${userKey}`;
  let appId;
  if (existing.length) {
    appId = existing[0].id;
    if (existing[0].status !== status) {
      await sql`UPDATE applications SET status = ${status}, last_evidence = ${'demo seed: ' + note}, updated_at = now() WHERE id = ${appId}`;
      await sql`INSERT INTO application_events (application_id, from_status, to_status, note, evidence)
                VALUES (${appId}, ${existing[0].status}, ${status}, ${note}, 'demo_seed')`;
    }
  } else {
    const rows = await sql`INSERT INTO applications (job_id, user_key, status, channel, last_evidence)
      VALUES (${jobId}, ${userKey}, ${status}, 'form', ${'demo seed: ' + note}) RETURNING id`;
    appId = rows[0].id;
    await sql`INSERT INTO application_events (application_id, from_status, to_status, note, evidence)
              VALUES (${appId}, 'queued', ${status}, ${note}, 'demo_seed')`;
  }
  if (status === 'needs_you') {
    const open = await sql`SELECT id FROM needs_you WHERE application_id = ${appId} AND resolved_at IS NULL`;
    if (!open.length) {
      await sql`INSERT INTO needs_you (application_id, field_key, question) VALUES
        (${appId}, 'notice_period', 'What is your notice period, and when could you start?'),
        (${appId}, 'salary_expectation', 'What annual salary range are you looking for?')`;
    }
  } else {
    await sql`UPDATE needs_you SET resolved_at = now() WHERE application_id = ${appId} AND resolved_at IS NULL`;
  }
}
const counts = await sql`SELECT status, count(*)::int AS n FROM applications WHERE user_key = ${userKey} GROUP BY status ORDER BY status`;
console.log('demo applications:', JSON.stringify(counts));
const open = await sql`SELECT count(*)::int AS n FROM needs_you WHERE resolved_at IS NULL`;
console.log('open questions:', open[0].n);
