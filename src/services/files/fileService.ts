import { randomUUID } from 'crypto';
import { PoolClient } from 'pg';
import { query, withTransaction } from '../../db/client';
import { config } from '../../config';
import { AuthContext } from '../../types';
import { randomToken, sha256 } from '../../utils/crypto';
import { getStorage } from '../../adapters/storage';
import { inspectFile } from './inspect';
import { getScanner } from './scanner';
import { logger } from '../../utils/logger';

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });
const isModerator = (a: AuthContext) => a.roles.some((r) => r === 'moderator' || r === 'admin');

const view = (r: any) => ({
  id: r.id as string, productId: r.product_id as string, name: r.original_name as string,
  sizeBytes: r.size_bytes as number, status: r.status as string, scanStatus: r.scan_status as string,
  reason: (r.reason ?? undefined) as string | undefined, isCurrent: r.current as boolean | undefined,
  createdAt: r.created_at as Date,
});

async function record(client: PoolClient, fileId: string, actorId: string, action: string, detail?: string) {
  await client.query('INSERT INTO file_events (file_id, actor_id, action, detail) VALUES ($1,$2,$3,$4)',
    [fileId, actorId, action, detail ?? null]);
}

async function wasSold(client: PoolClient, fileId: string): Promise<boolean> {
  const res = await client.query('SELECT 1 FROM order_items WHERE file_id = $1 LIMIT 1', [fileId]);
  return Boolean(res.rowCount);
}

/** Deletes stored bytes only when no order refers to the file. */
async function discard(keys: string[]) {
  for (const key of keys) {
    await getStorage().remove(key).catch((e) => logger.error('Stored file could not be deleted', { key, error: e.message }));
  }
}

export async function assertOwner(auth: AuthContext, productId: string) {
  const res = await query('SELECT seller_id FROM products WHERE id = $1', [productId]);
  if (!res.rows[0]) throw fail(404, 'Product not found');
  if (res.rows[0].seller_id !== auth.userId) throw fail(403, 'This is not your product');
}

export async function upload(auth: AuthContext, productId: string, name: string, mimeType: string, data: Buffer) {
  await assertOwner(auth, productId);
  inspectFile({ name, mimeType, data, allowed: config.uploads.allowedTypes, maxBytes: config.uploads.maxBytes });
  const scan = await getScanner().scan(data);
  const id = randomUUID();
  const key = `files/${auth.userId}/${randomToken(24)}`; // never derived from the file name
  await getStorage().put(key, data, mimeType);
  const stale: string[] = [];
  try {
    await withTransaction(async (client) => {
      // One upload per seller at a time here, so the review-queue limit cannot be raced.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [auth.userId]);
      const pending = await client.query(
        `SELECT COUNT(*)::int AS n FROM product_files WHERE seller_id = $1 AND status = 'quarantined' AND product_id <> $2`,
        [auth.userId, productId]);
      if (pending.rows[0].n >= config.uploads.maxPending) throw fail(429, 'Too many files are waiting for review');
      // Lock the product so two uploads cannot both stay pending.
      await client.query('SELECT 1 FROM products WHERE id = $1 FOR UPDATE', [productId]);
      const old = await client.query(
        `UPDATE product_files SET status = 'replaced' WHERE product_id = $1 AND status = 'quarantined' RETURNING id, storage_key`, [productId]);
      for (const f of old.rows) {
        stale.push(f.storage_key);
        await record(client, f.id, auth.userId, 'replaced', 'A newer upload arrived');
      }
      await client.query(
        `INSERT INTO product_files (id, product_id, seller_id, storage_key, original_name, mime_type, size_bytes, sha256, status, scan_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, productId, auth.userId, key, name, mimeType, data.length, sha256(data),
          scan === 'infected' ? 'rejected' : 'quarantined', scan]);
      await record(client, id, auth.userId, 'uploaded', name);
      if (scan === 'infected') await record(client, id, auth.userId, 'rejected', 'Failed the malware scan');
    });
  } catch (e) {
    await discard([key]);
    throw e;
  }
  await discard(stale);
  return getFile(id);
}

export async function getFile(id: string) {
  const res = await query(
    `SELECT f.*, p.current_file_id = f.id AS current FROM product_files f JOIN products p ON p.id = f.product_id WHERE f.id = $1`, [id]);
  if (!res.rows[0]) throw fail(404, 'File not found');
  return view(res.rows[0]);
}

export async function listFiles(auth: AuthContext, productId: string) {
  if (!isModerator(auth)) await assertOwner(auth, productId);
  const res = await query(
    `SELECT f.*, p.current_file_id = f.id AS current FROM product_files f JOIN products p ON p.id = f.product_id
     WHERE f.product_id = $1 AND f.status <> 'deleted' ORDER BY f.created_at DESC`, [productId]);
  return res.rows.map(view);
}

async function lockFile(client: PoolClient, id: string) {
  // Product first, then file: the same order as uploads, to avoid deadlocks.
  await client.query('SELECT 1 FROM products WHERE id = (SELECT product_id FROM product_files WHERE id = $1) FOR UPDATE', [id]);
  const res = await client.query(
    `SELECT f.*, p.current_file_id, p.status AS product_status FROM product_files f JOIN products p ON p.id = f.product_id
     WHERE f.id = $1 FOR UPDATE OF f`, [id]);
  if (!res.rows[0]) throw fail(404, 'File not found');
  return res.rows[0];
}

export async function review(auth: AuthContext, id: string, decision: 'approve' | 'reject', reason?: string) {
  if (!isModerator(auth)) throw fail(403, 'Moderators only');
  const stale: string[] = [];
  await withTransaction(async (client) => {
    const f = await lockFile(client, id);
    if (f.seller_id === auth.userId) throw fail(403, 'You cannot review your own file');
    if (decision === 'approve') {
      if (f.status !== 'quarantined') throw fail(400, 'Only quarantined files can be approved');
      await client.query(`UPDATE product_files SET status = 'approved', reviewed_by = $1, reviewed_at = NOW() WHERE id = $2`, [auth.userId, id]);
      if (f.current_file_id) {
        await client.query(`UPDATE product_files SET status = 'replaced' WHERE id = $1`, [f.current_file_id]);
        await record(client, f.current_file_id, auth.userId, 'replaced', 'A new version was approved');
        // Earlier buyers keep their version, so it is kept if it was sold.
        if (!(await wasSold(client, f.current_file_id))) {
          const old = await client.query('SELECT storage_key FROM product_files WHERE id = $1', [f.current_file_id]);
          stale.push(old.rows[0].storage_key);
        }
      }
      await client.query('UPDATE products SET current_file_id = $1, updated_at = NOW() WHERE id = $2', [id, f.product_id]);
      await record(client, id, auth.userId, 'approved', reason);
    } else {
      if (!['quarantined', 'approved', 'replaced'].includes(f.status)) throw fail(400, 'This file cannot be rejected');
      if (!reason) throw fail(400, 'Give a reason for rejecting');
      await client.query(`UPDATE product_files SET status = 'rejected', reason = $1, reviewed_by = $2, reviewed_at = NOW() WHERE id = $3`,
        [reason, auth.userId, id]);
      // Rejecting a live file takes the product off sale.
      if (f.current_file_id === id) {
        await client.query(`UPDATE products SET current_file_id = NULL, status = 'suspended', updated_at = NOW() WHERE id = $1`, [f.product_id]);
      }
      await record(client, id, auth.userId, 'rejected', reason);
    }
  });
  await discard(stale);
  return getFile(id);
}

export async function removeFile(auth: AuthContext, id: string) {
  const stale: string[] = [];
  await withTransaction(async (client) => {
    const f = await lockFile(client, id);
    if (f.seller_id !== auth.userId) throw fail(403, 'This is not your file');
    if (f.status === 'deleted') throw fail(404, 'File not found');
    if (await wasSold(client, id)) throw fail(409, 'Buyers have this file, so it cannot be deleted');
    await client.query(`UPDATE product_files SET status = 'deleted' WHERE id = $1`, [id]);
    if (f.current_file_id === id) {
      // Deleting a file never lifts a suspension or rejection.
      await client.query(
        `UPDATE products SET current_file_id = NULL,
           status = CASE WHEN status IN ('suspended','rejected','archived') THEN status ELSE 'draft' END, updated_at = NOW()
         WHERE id = $1`, [f.product_id]);
    }
    await record(client, id, auth.userId, 'deleted');
    stale.push(f.storage_key);
  });
  await discard(stale);
}

/** Lets a moderator (or the owner) fetch a file for checking. */
export async function inspectionLink(auth: AuthContext, id: string) {
  const res = await query(`SELECT * FROM product_files WHERE id = $1 AND status <> 'deleted'`, [id]);
  const f = res.rows[0];
  if (!f) throw fail(404, 'File not found');
  if (!isModerator(auth) && f.seller_id !== auth.userId) throw fail(403, 'This is not your file');
  return getStorage().downloadUrl(f.storage_key, f.original_name, config.storage.signedUrlTtlSeconds);
}

export async function history(auth: AuthContext, id: string) {
  const owner = await query('SELECT seller_id FROM product_files WHERE id = $1', [id]);
  if (!owner.rows[0]) throw fail(404, 'File not found');
  if (!isModerator(auth) && owner.rows[0].seller_id !== auth.userId) throw fail(403, 'This is not your file');
  const res = await query('SELECT action, detail, actor_id, created_at FROM file_events WHERE file_id = $1 ORDER BY id', [id]);
  return res.rows.map((r) => ({ action: r.action, detail: r.detail, actorId: r.actor_id, at: r.created_at }));
}

export async function moderationQueue() {
  const [files, products, bundles] = await Promise.all([
    query(`SELECT f.id, f.original_name AS name, f.size_bytes AS "sizeBytes", f.scan_status AS "scanStatus", p.title AS "productTitle",
             EXISTS (SELECT 1 FROM product_files o WHERE o.sha256 = f.sha256 AND o.seller_id <> f.seller_id) AS "sameContentElsewhere"
           FROM product_files f JOIN products p ON p.id = f.product_id WHERE f.status = 'quarantined' ORDER BY f.created_at LIMIT 50`),
    query(`SELECT id, title, description, price_minor AS "priceMinor", currency, current_file_id IS NOT NULL AS "hasApprovedFile"
           FROM products WHERE status = 'pending_review' ORDER BY updated_at LIMIT 50`),
    query(`SELECT id, title, price_minor AS "priceMinor", currency FROM bundles WHERE status = 'pending_review' ORDER BY created_at LIMIT 50`),
  ]);
  return { files: files.rows, products: products.rows, bundles: bundles.rows };
}
