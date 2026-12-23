import { neon } from '@neondatabase/serverless';
import { readFileSync } from 'node:fs';
import os from 'node:os';
const url = readFileSync(os.homedir() + '/.neon_jobs', 'utf8').trim();
const sql = neon(url);
const cons = await sql`
  SELECT conname, pg_get_constraintdef(oid) AS def
  FROM pg_constraint WHERE conrelid = 'applications'::regclass`;
console.log(JSON.stringify(cons, null, 1));
const cols = await sql`SELECT column_name, data_type FROM information_schema.columns WHERE table_name='needs_you' ORDER BY ordinal_position`;
console.log(JSON.stringify(cols.map((c) => c.column_name)));
