import { Request, Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { hmacSha256, sha256, timingSafeEqual } from '../../utils/crypto';

const COOKIE = 'ob_staging';

/**
 * One shared password in front of the whole staging site, so it is not public.
 * Payment messages and the health check stay open: the webhook checks its own signature.
 */
export function stagingGate(password: string) {
  const pass = sha256(password);
  const proof = hmacSha256(password, 'omnibiz-staging');
  const wrong = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false });

  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Environment', 'staging');
    if (req.path === '/health' || req.path.startsWith('/webhooks/')) return next();

    const cookie = new RegExp(`(?:^|; )${COOKIE}=([a-f0-9]{64})`).exec(req.headers.cookie ?? '')?.[1];
    if (cookie && timingSafeEqual(cookie, proof)) return next();

    const [scheme, encoded] = (req.headers.authorization ?? '').split(' ');
    const given = scheme === 'Basic' ? Buffer.from(encoded ?? '', 'base64').toString().replace(/^[^:]*:/, '') : '';
    if (given && timingSafeEqual(sha256(given), pass)) {
      res.cookie(COOKIE, proof, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 12 * 3600 * 1000 });
      return next();
    }
    wrong(req, res, () => {
      res.setHeader('WWW-Authenticate', 'Basic realm="OMNIBIZ STAGING", charset="UTF-8"');
      res.status(401).type('text').send('Staging site. Enter the access password.');
    });
  };
}
