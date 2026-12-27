/**
 * DEMO ONLY. Mounted only when mock payments are allowed (development or test
 * with ALLOW_MOCK_PAYMENTS=true). Never available in production.
 */
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config';
import { query } from '../db/client';
import { authMiddleware, AuthenticatedRequest } from '../api/middleware/auth';
import { markOrderPaid } from '../services/orders/orderService';

export const DEMO_USERS = {
  buyer: { id: '10000000-0000-4000-8000-000000000001', roles: ['user'] },
  seller: { id: '10000000-0000-4000-8000-000000000002', roles: ['user'] },
  moderator: { id: '10000000-0000-4000-8000-000000000003', roles: ['moderator'] },
};

const router = Router();

router.post('/login', (req, res, next) => {
  try {
    const { as } = z.object({ as: z.enum(['buyer', 'seller']) }).parse(req.body);
    const user = DEMO_USERS[as];
    const token = jwt.sign({ sub: user.id, roles: user.roles }, config.jwt.secret,
      { issuer: config.jwt.issuer, audience: config.jwt.audience, expiresIn: '8h' });
    res.json({ token, userId: user.id, as });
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
