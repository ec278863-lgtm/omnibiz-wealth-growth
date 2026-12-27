import { Router, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../../config';
import * as auth from '../../services/auth/authService';
import { authMiddleware, AuthenticatedRequest, fromOurApp, sessionToken, SESSION_COOKIE } from '../middleware/auth';

const router = Router();

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: !config.isLocal, path: '/', maxAge: config.session.maxHours * 3600_000,
  });
}

const email = z.string().trim().email().max(254);
const password = z.string().min(10, 'Password needs at least 10 characters').max(200);
const limit = rateLimit({
  windowMs: 15 * 60_000, max: config.session.attemptsPerWindow,
  standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Try again later.' },
});

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!fromOurApp(req)) return res.status(403).json({ error: 'Request blocked' });
  next();
});

router.post('/register', limit, async (req, res, next) => {
  try {
    const b = z.object({ email, password, seller: z.boolean().optional() }).strict().parse(req.body);
    const { user, recoveryCodes } = await auth.register(b.email!, b.password!, b.seller ?? false);
    setSessionCookie(res, await auth.createSession(user.id));
    res.status(201).json({ user, recoveryCodes });
  } catch (e) { next(e); }
});

router.post('/login', limit, async (req, res, next) => {
  try {
    const b = z.object({ email, password: z.string().max(200) }).parse(req.body);
    const user = await auth.login(b.email!, b.password!);
    const old = sessionToken(req);
    if (old) await auth.endSession(old);
    setSessionCookie(res, await auth.createSession(user.id));
    res.json({ user });
  } catch (e) { next(e); }
});

router.post('/recover', limit, async (req, res, next) => {
  try {
    const b = z.object({ email, code: z.string().max(40), newPassword: password }).parse(req.body);
    res.json(await auth.recover(b.email!, b.code!, b.newPassword!));
  } catch (e) { next(e); }
});

router.post('/logout', async (req, res, next) => {
  try {
    const token = sessionToken(req);
    if (token) await auth.endSession(token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  } catch (e) { next(e); }
});

router.get('/me', authMiddleware(false), (req: AuthenticatedRequest, res) => {
  const a = req.auth;
  res.json({ user: a ? { id: a.userId, email: a.email, roles: a.roles, isDemo: a.isDemo ?? false } : null });
});

router.post('/password', limit, authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const b = z.object({ currentPassword: z.string().max(200), newPassword: password }).parse(req.body);
    const result = await auth.changePassword(req.auth!.userId, b.currentPassword!, b.newPassword!);
    setSessionCookie(res, await auth.createSession(req.auth!.userId));
    res.json(result);
  } catch (e) { next(e); }
});

router.post('/become-seller', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try { res.json({ user: await auth.becomeSeller(req.auth!.userId) }); } catch (e) { next(e); }
});

export default router;
