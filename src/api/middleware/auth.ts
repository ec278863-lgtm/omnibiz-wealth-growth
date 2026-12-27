import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../../config';
import { AuthContext } from '../../types';
import { userForSession } from '../../services/auth/authService';

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext & { isDemo?: boolean };
}

export const SESSION_COOKIE = 'ob_session';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sessionToken(req: Request): string | undefined {
  const match = (req.headers.cookie ?? '').match(/(?:^|;\s*)ob_session=([a-f0-9]{64})/);
  return match?.[1];
}

/** Browsers cannot add this header from another website without permission, which blocks CSRF. */
export function fromOurApp(req: Request): boolean {
  return ['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('x-requested-with') === 'omnibiz';
}

async function identify(req: AuthenticatedRequest): Promise<void> {
  const cookie = sessionToken(req);
  if (cookie) {
    const user = await userForSession(cookie);
    if (user) req.auth = { userId: user.id, roles: user.roles, email: user.email, isDemo: user.isDemo };
    return;
  }
  // Tokens from the main OMNIBIZ app. Off unless EXTERNAL_JWT=true.
  const header = req.headers.authorization;
  if (config.jwt.enabled && header?.startsWith('Bearer ')) {
    try {
      const p = jwt.verify(header.slice(7), config.jwt.secret, {
        algorithms: ['HS256'], issuer: config.jwt.issuer, audience: config.jwt.audience,
      }) as any;
      const roles: unknown = p.roles ?? ['buyer'];
      // A token must expire and name a real user ID.
      if (typeof p.exp !== 'number' || !UUID.test(String(p.sub)) || !Array.isArray(roles)) return;
      req.auth = { userId: p.sub, roles: roles.filter((r): r is string => typeof r === 'string'), email: p.email };
    } catch { /* treated as signed out */ }
  }
}

export function authMiddleware(required = true) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      await identify(req);
      if (req.auth && sessionToken(req) && !fromOurApp(req)) {
        return res.status(403).json({ error: 'Request blocked' });
      }
      if (required && !req.auth) return res.status(401).json({ error: 'Please sign in' });
      next();
    } catch (e) { next(e); }
  };
}

export function requireRole(...roles: string[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: 'Please sign in' });
    if (!roles.some((r) => req.auth!.roles.includes(r))) return res.status(403).json({ error: 'Not allowed for your account' });
    next();
  };
}

const signedIn = authMiddleware();
const sellerRole = requireRole('seller');

/** Signed in as a seller. */
export function seller(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  signedIn(req, res, (err?: unknown) => (err ? next(err) : sellerRole(req, res, next)));
}
