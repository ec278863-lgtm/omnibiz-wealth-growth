import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth';
import * as shops from '../../services/storefront/storefrontService';

const router = Router();

router.get('/categories', async (_req, res, next) => {
  try { res.json({ categories: await shops.listCategories() }); } catch (e) { next(e); }
});

router.get('/me', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try { res.json({ shop: await shops.getStorefront(req.auth!.userId) }); } catch (e) { next(e); }
});

router.put('/me', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const b = z.object({
      displayName: z.string().trim().min(2).max(60),
      bio: z.string().max(500).optional(),
      isPublic: z.boolean().optional(),
    }).strict().parse(req.body) as { displayName: string; bio?: string; isPublic?: boolean };
    res.json({ shop: await shops.saveStorefront(req.auth!.userId, b) });
  } catch (e) { next(e); }
});

router.get('/:sellerId', async (req, res, next) => {
  try {
    const shop = await shops.getStorefront(z.string().uuid().parse(req.params.sellerId));
    if (!shop || !shop.isPublic) return res.status(404).json({ error: 'Shop not found' });
    res.json({ shop });
  } catch (e) { next(e); }
});

export default router;
