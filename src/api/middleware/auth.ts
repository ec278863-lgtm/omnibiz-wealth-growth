import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../../config';
import { AuthContext } from '../../types';

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}

/**
 * JWT verification contract for main OMNIBIZ app.
 * Main app issues tokens; this module verifies them.
 */
export function authMiddleware(required = true) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      if (required) {
        return res.status(401).json({ error: 'Missing or invalid authorization header' });
      }
      return next();
    }

    const token = header.slice(7);
    try {
      const payload = jwt.verify(token, config.jwt.secret, {
        issuer: config.jwt.issuer,
        audience: config.jwt.audience,
      }) as any;

      req.auth = {
        userId: payload.sub || payload.userId,
        roles: payload.roles || ['user'],
        email: payload.email,
        kycStatus: payload.kycStatus,
        country: payload.country,
      };
      next();
    } catch (err: any) {
      return res.status(401).json({ error: 'Invalid or expired token', detail: err.message });
    }
  };
}

export function requireRole(...roles: string[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ error: 'Unauthorized' });
    const has = roles.some((r) => req.auth!.roles.includes(r));
    if (!has) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}
