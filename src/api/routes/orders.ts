import { config } from '../../config';
import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthenticatedRequest, seller } from '../middleware/auth';
import * as orderService from '../../services/orders/orderService';
import * as deliveryService from '../../services/delivery/deliveryService';
import * as ledgerService from '../../services/ledger/ledgerService';

const router = Router();

const checkoutSchema = z.object({
  productId: z.string().uuid().optional(),
  bundleId: z.string().uuid().optional(),
  quantity: z.number().int().min(1).max(10).optional(),
  referralCode: z.string().optional(),
  affiliateCode: z.string().optional(),
  buyerEmail: z.string().email(),
  buyerName: z.string().optional(),
  callbackUrl: z.string().url().refine(
    // Once deployed, the payment page may only send buyers back to this site.
    (url) => !config.publicUrl || config.isLocal || new URL(url).origin === config.publicUrl,
    'callbackUrl must be on this site'),
  preferredProvider: z.enum(['paystack', 'flutterwave', 'stripe', 'mock']).optional(),
}).refine((v) => Boolean(v.productId) !== Boolean(v.bundleId), { message: 'Send productId or bundleId, not both' })
  .refine((v) => !v.bundleId || !v.quantity || v.quantity === 1, { message: 'Bundles have a quantity of 1' });

router.post('/checkout', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = checkoutSchema.parse(req.body);
    const result = await orderService.createOrderAndInitiatePayment(req.auth!, input);
    res.status(201).json(result);
  } catch (e) { next(e); }
});

router.get('/me', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const orders = await orderService.listBuyerOrders(req.auth!.userId);
    res.json({ orders });
  } catch (e) { next(e); }
});

router.get('/:id', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const order = await orderService.getOrderById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Not found' });
    if (order.buyerId !== req.auth!.userId && !req.auth!.roles.includes('admin')) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    res.json(order);
  } catch (e) { next(e); }
});

router.get('/entitlements/me', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const entitlements = await deliveryService.listBuyerEntitlements(req.auth!.userId);
    res.json({ entitlements: entitlements.map(({ tokenHash, ...e }) => e) });
  } catch (e) { next(e); }
});

router.post('/entitlements/:id/token', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await deliveryService.issueDownloadToken(req.auth!.userId, req.params.id);
    res.json(result);
  } catch (e) { next(e); }
});

router.post('/download/redeem', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { token } = z.object({ token: z.string().min(1).max(200) }).parse(req.body);
    const result = await deliveryService.redeemDownloadToken(token!, req.auth!.userId);
    res.json(result);
  } catch (e) { next(e); }
});

router.get('/earnings/me', seller, async (req: AuthenticatedRequest, res, next) => {
  try {
    const summary = await ledgerService.getSellerEarningsSummary(req.auth!.userId);
    const entries = await ledgerService.listLedgerEntries(req.auth!.userId, { limit: 50 });
    res.json({ summary, recentEntries: entries });
  } catch (e) { next(e); }
});

export default router;
