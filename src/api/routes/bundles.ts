import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthenticatedRequest, requireRole } from '../middleware/auth';
import * as bundles from '../../services/bundles/bundleService';

const router = Router();
const id = z.string().uuid();
const money = z.number().int().positive().max(2_000_000_000);

router.post('/', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      title: z.string().min(3).max(200),
      priceMinor: money,
      items: z.array(z.object({ productId: id, isGift: z.boolean().optional() })).min(2).max(10),
    }).parse(req.body) as Parameters<typeof bundles.createBundle>[1];
    res.status(201).json(await bundles.createBundle(req.auth!, input));
  } catch (e) { next(e); }
});

router.get('/', async (req, res, next) => {
  try {
    const f = z.object({ sellerId: id.optional(), productId: id.optional() }).parse(req.query);
    res.json({ bundles: await bundles.listPublicBundles(f) });
  } catch (e) { next(e); }
});

router.get('/mine', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try { res.json({ bundles: await bundles.listSellerBundles(req.auth!.userId) }); } catch (e) { next(e); }
});

router.post('/gift-offers', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const b = z.object({ giftProductId: id, thresholdMinor: money }).parse(req.body);
    res.status(201).json(await bundles.createGift(req.auth!, b.giftProductId, b.thresholdMinor));
  } catch (e) { next(e); }
});

router.get('/gift-offers/:sellerId', async (req, res, next) => {
  try { res.json({ offers: await bundles.listGifts(id.parse(req.params.sellerId)) }); } catch (e) { next(e); }
});

router.delete('/gift-offers/:id', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try { await bundles.removeGift(req.auth!, id.parse(req.params.id)); res.status(204).end(); } catch (e) { next(e); }
});

router.put('/tiers/:productId', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const b = z.object({
      tiers: z.array(z.object({
        minQuantity: z.number().int().min(2).max(10),
        discountBps: z.number().int().min(1).max(9000),
      })).max(5),
    }).parse(req.body);
    const tiers = b.tiers as { minQuantity: number; discountBps: number }[];
    res.json({ tiers: await bundles.setTiers(req.auth!, id.parse(req.params.productId), tiers) });
  } catch (e) { next(e); }
});

router.get('/tiers/:productId', async (req, res, next) => {
  try { res.json({ tiers: await bundles.getTiers(id.parse(req.params.productId)) }); } catch (e) { next(e); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const bundle = await bundles.getBundle(id.parse(req.params.id));
    if (!bundle.available) return res.status(404).json({ error: 'Bundle not available' });
    res.json(bundle);
  } catch (e) { next(e); }
});

router.get('/:id/profit', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const q = z.object({
      otherCostMinor: z.coerce.number().int().min(0).default(0),
      refundBps: z.coerce.number().int().min(0).max(10000).default(0),
    }).parse(req.query);
    res.json(await bundles.bundleProfit(req.auth!, id.parse(req.params.id),
      { otherCostMinor: q.otherCostMinor ?? 0, refundBps: q.refundBps ?? 0 }));
  } catch (e) { next(e); }
});

router.post('/:id/moderate', authMiddleware(), requireRole('admin', 'moderator'), async (req, res, next) => {
  try {
    const { decision } = z.object({ decision: z.enum(['approve', 'reject']) }).parse(req.body);
    res.json(await bundles.moderateBundle(id.parse(req.params.id), decision));
  } catch (e) { next(e); }
});

router.post('/:id/archive', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try { await bundles.archiveBundle(req.auth!, id.parse(req.params.id)); res.status(204).end(); } catch (e) { next(e); }
});

export default router;
