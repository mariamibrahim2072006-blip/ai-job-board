import { currentUser, signup, login, logout, createSession, sessionCookie, clearCookie, demoLogin } from '../lib/auth.js';
import { hasDb } from '../lib/db.js';

// GET  /api/auth                -> who am I
// POST /api/auth {action}       -> signup | login | logout
export default async function handler(req, res) {
  if (!hasDb()) { res.status(503).json({ error: 'DATABASE_URL not configured' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const user = await currentUser(req);
      res.status(200).json({ user: user ? { id: user.id, email: user.email, name: user.name } : null });
      return;
    }
    if (req.method !== 'POST') { res.status(405).json({ error: 'GET or POST only' }); return; }
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const action = String(body.action || '');
    if (action === 'demo') {
      const user = await demoLogin(process.env.DEMO_EMAIL || 'demo@ai-job-board.local');
      const token = await createSession(user.id);
      res.setHeader('Set-Cookie', sessionCookie(token));
      res.status(200).json({ ok: true, user: { id: user.id, email: user.email, name: user.name } });
      return;
    }
    if (action === 'logout') {
      await logout(req);
      res.setHeader('Set-Cookie', clearCookie());
      res.status(200).json({ ok: true, user: null });
      return;
    }
    const user = action === 'signup'
      ? await signup({ email: body.email, password: body.password, name: body.name })
      : action === 'login'
        ? await login({ email: body.email, password: body.password })
        : (() => { throw new Error('action must be signup, login, demo or logout'); })();
    const token = await createSession(user.id);
    res.setHeader('Set-Cookie', sessionCookie(token));
    res.status(200).json({ ok: true, user: { id: user.id, email: user.email, name: user.name } });
  } catch (err) {
    res.status(400).json({ error: String((err && err.message) || err) });
  }
}
