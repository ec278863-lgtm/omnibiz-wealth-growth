import { randomUUID as uuidv4 } from 'crypto';
import { PoolClient } from 'pg';
import { query } from '../../db/client';
import { DownloadEntitlement } from '../../types';
import { config } from '../../config';
import { getStorage, linkSeconds } from '../../adapters/storage';
import { randomToken, sha256 } from '../../utils/crypto';
import { logger } from '../../utils/logger';

function rowToEntitlement(row: any): DownloadEntitlement {
  return {
    id: row.id,
    orderId: row.order_id,
    orderItemId: row.order_item_id,
    productId: row.product_id,
    buyerId: row.buyer_id,
    downloadCount: row.download_count,
    downloadLimit: row.download_limit,
    tokenHash: row.token_hash,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

export async function createEntitlement(
  params: {
    orderId: string;
    orderItemId: string;
    productId: string;
    buyerId: string;
    downloadLimit: number;
    fileId?: string;
  },
  client?: PoolClient
): Promise<DownloadEntitlement> {
  const id = uuidv4();
  const expiresAt = new Date(Date.now() + config.download.tokenTtlSeconds * 1000 * 24); // longer for entitlement
  const q = client ? client.query.bind(client) : query;

  const result = await q(
    `INSERT INTO download_entitlements (
      id, order_id, order_item_id, product_id, buyer_id, download_limit, expires_at, file_id
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [id, params.orderId, params.orderItemId, params.productId, params.buyerId, params.downloadLimit, expiresAt, params.fileId ?? null]
  );
  return rowToEntitlement(result.rows[0]);
}

/**
 * Issue a short-lived download token. Returns token string (not stored in plain text).
 */
export async function issueDownloadToken(
  buyerId: string,
  entitlementId: string
): Promise<{ token: string; expiresAt: Date; remainingDownloads: number }> {
  const result = await query(
    'SELECT * FROM download_entitlements WHERE id = $1',
    [entitlementId]
  );
  const row = result.rows[0];
  if (!row) throw new Error('Entitlement not found');
  if (row.buyer_id !== buyerId) throw new Error('Not authorized');
  if (row.revoked_at) throw new Error('Download access has been revoked');
  if (new Date(row.expires_at) < new Date()) throw new Error('Entitlement expired');
  if (row.download_count >= row.download_limit) {
    throw new Error('Download limit reached');
  }

  const token = randomToken(24);
  const tokenHash = sha256(token);
  const tokenExpires = new Date(Date.now() + config.download.tokenTtlSeconds * 1000);

  await query(
    `UPDATE download_entitlements SET token_hash = $1, token_expires_at = $2 WHERE id = $3`,
    [tokenHash, tokenExpires, entitlementId]
  );

  return {
    token,
    expiresAt: tokenExpires,
    remainingDownloads: row.download_limit - row.download_count,
  };
}

/**
 * Spends a one-time token and returns a short-lived signed link. The order must still be
 * paid and the bought file must still be approved (or an older approved version).
 */
export async function redeemDownloadToken(
  token: string,
  buyerId: string
): Promise<{ productId: string; signedUrl: string; fileName: string; expiresInSeconds: number }> {
  // Single statement: all checks and the spending of the token happen together.
  const result = await query(
    `UPDATE download_entitlements e
     SET download_count = e.download_count + 1, token_hash = NULL, token_expires_at = NULL
     FROM product_files f, orders o
     WHERE f.id = e.file_id AND o.id = e.order_id AND e.token_hash = $1 AND e.buyer_id = $2
       AND e.token_expires_at > NOW() AND e.expires_at > NOW() AND e.revoked_at IS NULL
       AND e.download_count < e.download_limit
       AND f.status IN ('approved','replaced') AND o.status IN ('paid','fulfilled')
     RETURNING e.id, e.product_id, f.storage_key, f.original_name`,
    [sha256(token), buyerId]
  );
  const row = result.rows[0];
  if (!row) throw new Error('Invalid or expired download token, or the file is no longer available');

  const ttl = linkSeconds(config.storage.signedUrlTtlSeconds);
  const signedUrl = await getStorage().downloadUrl(row.storage_key, row.original_name, ttl);
  logger.info('Download redeemed', { entitlementId: row.id, productId: row.product_id });
  return { productId: row.product_id, signedUrl, fileName: row.original_name, expiresInSeconds: ttl };
}

export async function revokeEntitlement(entitlementId: string, reason: string): Promise<void> {
  await query(
    `UPDATE download_entitlements SET revoked_at = NOW() WHERE id = $1`,
    [entitlementId]
  );
  logger.info('Entitlement revoked', { entitlementId, reason });
}

export async function listBuyerEntitlements(buyerId: string): Promise<DownloadEntitlement[]> {
  const result = await query(
    `SELECT * FROM download_entitlements WHERE buyer_id = $1 ORDER BY created_at DESC`,
    [buyerId]
  );
  return result.rows.map(rowToEntitlement);
}
