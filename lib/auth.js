import crypto from 'node:crypto';
import { sql } from './db.js';

const SESSION_DAYS = 30;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  try {
    const [alg, salt, hash] = String(stored).split(':');
    if (alg !== 'scrypt') return false;
    const candidate = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  } catch { return false; }
}

export function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

export function sessionCookie(token, maxAgeSeconds = SESSION_DAYS * 86400) {
  return `jb_session=${token}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${maxAgeSeconds}`;
}

export function clearCookie() {
  return 'jb_session=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0';
}

export async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await sql().query(
    `INSERT INTO sessions (token, user_id, expires_at) VALUES ($1,$2, now() + interval '${SESSION_DAYS} days')`,
    [token, userId]);
  return token;
}

export async function currentUser(req) {
  const token = parseCookies(req.headers.cookie).jb_session;
  if (!token) return null;
  const rows = await sql().query(
    `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = $1 AND s.expires_at > now()`, [token]);
  if (!rows.length) return null;
  return { ...rows[0], userKey: `u${rows[0].id}` };
}

export async function requireUser(req, res) {
  const user = await currentUser(req);
  if (!user) { res.status(401).json({ error: 'sign in required' }); return null; }
  return user;
}

export async function signup({ email, password, name }) {
  const clean = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) throw new Error('valid email required');
  if (String(password || '').length < 8) throw new Error('password must be at least 8 characters');
  const existing = await sql().query(`SELECT id FROM users WHERE email=$1`, [clean]);
  if (existing.length) throw new Error('an account with that email already exists');
  const rows = await sql().query(
    `INSERT INTO users (email, password_hash, name) VALUES ($1,$2,$3) RETURNING id, email, name`,
    [clean, hashPassword(password), (name || '').slice(0, 80) || null]);
  return rows[0];
}

export async function login({ email, password }) {
  const clean = String(email || '').trim().toLowerCase();
  const rows = await sql().query(`SELECT id, email, name, password_hash FROM users WHERE email=$1`, [clean]);
  if (!rows.length || !verifyPassword(password, rows[0].password_hash)) throw new Error('wrong email or password');
  return { id: rows[0].id, email: rows[0].email, name: rows[0].name };
}

// The public demo account: a session without a password, used by the "Open the demo" button.
// It can only ever reach the demo user, which holds placeholder data.
export async function demoLogin(email) {
  const clean = String(email || 'demo@ai-job-board.local').trim().toLowerCase();
  const rows = await sql().query(`SELECT id, email, name FROM users WHERE email=$1`, [clean]);
  if (!rows.length) throw new Error('the demo account is not set up on this deployment');
  return rows[0];
}

export async function logout(req) {
  const token = parseCookies(req.headers.cookie).jb_session;
  if (token) await sql().query(`DELETE FROM sessions WHERE token=$1`, [token]);
}
