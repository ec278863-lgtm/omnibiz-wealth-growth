import express, { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import { query } from '../../db/client';
import * as files from '../../services/files/fileService';
import { attachment, getStorage, LocalStorage } from '../../adapters/storage';
import { uploadSlots } from '../middleware/uploadSlots';
import { authMiddleware, AuthenticatedRequest, requireRole, seller } from '../middleware/auth';

const id = z.string().uuid();
const moderator = [authMiddleware(), requireRole('moderator', 'admin')];

/** Mounted under /api/v1/products */
export const productFiles = Router();

const slots = uploadSlots();

productFiles.put('/:id/files', seller,
  // Refuse strangers before reading their upload into memory.
  async (req: AuthenticatedRequest, _res: express.Response, next: express.NextFunction) => {
    try { await files.assertOwner(req.auth!, id.parse(req.params.id)); next(); } catch (e) { next(e); }
  },
  slots,
  express.raw({ type: () => true, limit: config.uploads.maxBytes, inflate: false }),
  async (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
    try {
      if (!Buffer.isBuffer(req.body)) throw Object.assign(new Error('Send the file as the request body'), { status: 400 });
      const name = z.string().max(200).parse(req.query.name);
      const type = (req.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      res.status(201).json(await files.upload(req.auth!, req.params.id, name, type, req.body));
    } catch (e) { next(e); }
  });

productFiles.get('/:id/files', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try { res.json({ files: await files.listFiles(req.auth!, id.parse(req.params.id)) }); } catch (e) { next(e); }
});

/** Mounted under /api/v1/files */
export const fileRouter = Router();

fileRouter.get('/limits', (_req, res) => {
  res.json({ allowedTypes: config.uploads.allowedTypes, maxBytes: config.uploads.maxBytes });
});

// Local storage only. The signature is the permission; R2 serves its own signed links.
fileRouter.get('/blob', async (req, res, next) => {
  try {
    const storage = getStorage();
    const q = z.object({ key: z.string(), name: z.string().max(200), expires: z.coerce.number().int(), sig: z.string() }).parse(req.query);
    if (!(storage instanceof LocalStorage) || !storage.verify(q.key!, q.name!, q.expires!, q.sig!)) {
      return res.status(403).json({ error: 'This download link is invalid or has expired' });
    }
    const live = await query(`SELECT 1 FROM product_files WHERE storage_key = $1 AND status <> 'deleted'`, [q.key]);
    if (!live.rowCount) return res.status(404).json({ error: 'File not found' });
    const data = await storage.read(q.key!);
    res.set({
      'Content-Type': 'application/octet-stream', 'Content-Disposition': attachment(q.name!),
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
    }).send(data);
  } catch (e) { next(e); }
});

fileRouter.post('/:id/review', moderator, async (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
  try {
    const b = z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().max(500).optional() }).parse(req.body);
    res.json(await files.review(req.auth!, id.parse(req.params.id), b.decision!, b.reason));
  } catch (e) { next(e); }
});

fileRouter.post('/:id/link', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try { res.json({ url: await files.inspectionLink(req.auth!, id.parse(req.params.id)) }); } catch (e) { next(e); }
});

fileRouter.get('/:id/events', authMiddleware(), async (req: AuthenticatedRequest, res, next) => {
  try { res.json({ events: await files.history(req.auth!, id.parse(req.params.id)) }); } catch (e) { next(e); }
});

fileRouter.delete('/:id', seller, async (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
  try { await files.removeFile(req.auth!, id.parse(req.params.id)); res.status(204).end(); } catch (e) { next(e); }
});

export const moderationRouter = Router();
moderationRouter.get('/queue', moderator, async (_req: express.Request, res: express.Response, next: express.NextFunction) => {
  try { res.json(await files.moderationQueue()); } catch (e) { next(e); }
});
