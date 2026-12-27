import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './auth';

/** Uploads are held in memory, so only a few may run at once. */
export function uploadSlots(perUser = 2, total = 6) {
  const active = new Map<string, number>();
  let running = 0;
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const user = req.auth!.userId;
    const mine = active.get(user) ?? 0;
    if (mine >= perUser || running >= total) {
      return res.status(429).json({ error: 'Another upload is still running. Try again shortly.' });
    }
    active.set(user, mine + 1);
    running++;
    res.once('close', () => {
      running--;
      const left = active.get(user)! - 1;
      if (left) active.set(user, left); else active.delete(user);
    });
    next();
  };
}
