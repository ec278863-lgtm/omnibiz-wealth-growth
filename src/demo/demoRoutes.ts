/**
 * DEMO ONLY. Mounted only when mock payments are allowed (development or test
 * with ALLOW_MOCK_PAYMENTS=true). Never available in production.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/client';
import { authMiddleware, AuthenticatedRequest, fromOurApp } from '../api/middleware/auth';
import { setSessionCookie } from '../api/routes/auth';
import { createSession } from '../services/auth/authService';
import { markOrderPaid } from '../services/orders/orderService';

export const DEMO_USERS = {
  buyer: { id: '10000000-0000-4000-8000-000000000001', email: 'demo-buyer@demo.invalid', roles: ['buyer'] },
  seller: { id: '10000000-0000-4000-8000-000000000002', email: 'demo-seller@demo.invalid', roles: ['buyer', 'seller'] },
};

/** Demo accounts have no password and can never be moderators (enforced by the database). */
export async function ensureDemoUser(as: keyof typeof DEMO_USERS) {
  const u = DEMO_USERS[as];
  await query(
    'INSERT INTO users (id, email, roles, is_demo) VALUES ($1,$2,$3,true) ON CONFLICT (id) DO NOTHING',
    [u.id, u.email, u.roles]
  );
  return u;
}

const router = Router();

router.post('/login', async (req, res, next) => {
  try {
    if (!fromOurApp(req)) return res.status(403).json({ error: 'Request blocked' });
    const { as } = z.object({ as: z.enum(['buyer', 'seller']) }).parse(req.body);
    const user = await ensureDemoUser(as!);
    setSessionCookie(res, await createSession(user.id));
    res.json({ userId: user.id, as });
  } catch (e) { next(e); }
});

/** Stands in for the provider webhook, for the buyer's own mock order only. */
router.post('/pay/:orderId', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const orderId = z.string().uuid().parse(req.params.orderId);
    const found = await query(
      `SELECT p.id, p.provider_reference FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE o.id = $1 AND o.buyer_id = $2 AND p.provider = 'mock' AND o.status = 'awaiting_payment'`,
      [orderId, req.auth!.userId]
    );
    const p = found.rows[0];
    if (!p) return res.status(404).json({ error: 'No unpaid test order found' });
    await markOrderPaid(orderId, p.id, p.provider_reference, `demo-${orderId}`);
    res.json({ status: 'paid', test: true });
  } catch (e) { next(e); }
});

export default router;
