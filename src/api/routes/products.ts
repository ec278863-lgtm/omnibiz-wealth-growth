import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthenticatedRequest, requireRole } from '../middleware/auth';
import * as productService from '../../services/products/productService';
import * as aiService from '../../services/ai/aiService';

const router = Router();

const createSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().min(10).max(20000),
  shortDescription: z.string().max(500).optional(),
  type: z.enum(['guide','ebook','template','research_pack','educational','directory','business_kit','informational','other']),
  categoryId: z.string().uuid().optional(),
  tags: z.array(z.string().max(50)).max(20).optional(),
  priceMinor: z.number().int().positive(),
  currency: z.string().length(3),
  licenceText: z.string().max(5000).optional(),
  downloadLimit: z.number().int().min(1).max(100).optional(),
  metadata: z.record(z.unknown()).optional(),
});

router.post('/', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = createSchema.parse(req.body);
    const product = await productService.createProduct(req.auth!, input);
    res.status(201).json(product);
  } catch (e) { next(e); }
});

router.get('/search', async (req, res, next) => {
  try {
    const result = await productService.searchProducts({
      query: req.query.q as string,
      categoryId: req.query.categoryId as string,
      currency: req.query.currency as string,
      minPrice: req.query.minPrice ? parseInt(req.query.minPrice as string, 10) : undefined,
      maxPrice: req.query.maxPrice ? parseInt(req.query.maxPrice as string, 10) : undefined,
      limit: req.query.limit ? parseInt(req.query.limit as string, 10) : 20,
      offset: req.query.offset ? parseInt(req.query.offset as string, 10) : 0,
    });
    res.json({ total: result.total, products: result.products.map(productService.toPublicProduct) });
  } catch (e) { next(e); }
});

router.get('/:id', authMiddleware(false), async (req: AuthenticatedRequest, res, next) => {
  try {
    const product = await productService.getProductById(req.params.id);
    if (!product) return res.status(404).json({ error: 'Not found' });
    const privileged = req.auth &&
      (req.auth.userId === product.sellerId || req.auth.roles.some((r) => r === 'admin' || r === 'moderator'));
    if (privileged) return res.json(product);
    if (product.status !== 'approved') return res.status(404).json({ error: 'Not found' });
    res.json(productService.toPublicProduct(product));
  } catch (e) { next(e); }
});

router.patch('/:id', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const product = await productService.updateProduct(req.auth!, req.params.id, createSchema.partial().strict().parse(req.body));
    res.json(product);
  } catch (e) { next(e); }
});

router.post('/:id/submit', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const product = await productService.submitForReview(req.auth!, req.params.id);
    res.json(product);
  } catch (e) { next(e); }
});

router.post('/:id/file', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { storageKey, fileHashSha256, fileSizeBytes, fileMimeType } = req.body;
    if (!storageKey || !fileHashSha256) {
      return res.status(400).json({ error: 'storageKey and fileHashSha256 required' });
    }
    const product = await productService.setProductFile(
      req.auth!,
      req.params.id,
      storageKey,
      fileHashSha256,
      fileSizeBytes || 0,
      fileMimeType || 'application/octet-stream'
    );
    res.json(product);
  } catch (e) { next(e); }
});

router.get('/seller/me', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const products = await productService.listSellerProducts(req.auth!.userId);
    res.json({ products });
  } catch (e) { next(e); }
});

router.post('/:id/moderate', authMiddleware(), requireRole('admin', 'moderator'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { decision, reason } = z.object({
      decision: z.enum(['approve', 'reject', 'suspend']),
      reason: z.string().max(1000).optional(),
    }).parse(req.body);
    const product = await productService.moderateProduct(req.auth!, req.params.id, decision, reason);
    res.json(product);
  } catch (e) { next(e); }
});

router.post('/ai/draft', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await aiService.draftDescription(req.body);
    res.json(result);
  } catch (e) { next(e); }
});

export default router;
