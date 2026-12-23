import { neon } from '@neondatabase/serverless';

let cached = null;
export function sql() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error('DATABASE_URL is not configured');
  if (!cached) cached = neon(url);
  return cached;
}

export function hasDb() {
  return !!(process.env.DATABASE_URL || process.env.POSTGRES_URL);
}
