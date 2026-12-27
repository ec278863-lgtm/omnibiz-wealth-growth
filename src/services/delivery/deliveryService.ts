import { v4 as uuidv4 } from 'uuid';
import { PoolClient } from 'pg';
import { query } from '../../db/client';
import { DownloadEntitlement } from '../../types';
import { config } from '../../config';
import { hmacSha256, randomToken, sha256 } from '../../utils/crypto';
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
  },
  client?: PoolClient
): Promise<DownloadEntitlement> {
  const id = uuidv4();
  const expiresAt = new Date(Date.now() + config.download.tokenTtlSeconds * 1000 * 24); // longer for entitlement
  const q = client ? client.query.bind(client) : query;

  const result = await q(
    `INSERT INTO download_entitlements (
      id, order_id, order_item_id, product_id, buyer_id, download_limit, expires_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [id, params.orderId, params.orderItemId, params.productId, params.buyerId, params.downloadLimit, expiresAt]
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
    `UPDATE download_entitlements SET token_hash = $1 WHERE id = $2`,
    [tokenHash, entitlementId]
  );

  return {
    token,
    expiresAt: tokenExpires,
    remainingDownloads: row.download_limit - row.download_count,
  };
}

/**
 * Validate token and return signed storage URL interface result.
 * Does not expose storage credentials.
 */
export async function redeemDownloadToken(
  token: string
): Promise<{ storageKey: string; productId: string; signedUrl: string; mimeType?: string }> {
  const tokenHash = sha256(token);
  const result = await query(
    `SELECT e.*, p.storage_key, p.file_mime_type, p.title
     FROM download_entitlements e
     JOIN products p ON p.id = e.product_id
     WHERE e.token_hash = $1`,
    [tokenHash]
  );
  const row = result.rows[0];
  if (!row) throw new Error('Invalid or expired download token');
  if (row.revoked_at) throw new Error('Access revoked');
  if (new Date(row.expires_at) < new Date()) throw new Error('Entitlement expired');
  if (row.download_count >= row.download_limit) throw new Error('Download limit reached');
  if (!row.storage_key) throw new Error('File unavailable');

  // Increment count
  await query(
    `UPDATE download_entitlements SET download_count = download_count + 1, token_hash = NULL WHERE id = $1`,
    [row.id]
  );

  // Signed URL interface — mock returns a placeholder; real adapter would sign S3/GCS URL
  const signedUrl = await generateSignedUrl(row.storage_key);

  logger.info('Download redeemed', { entitlementId: row.id, productId: row.product_id });
  return {
    storageKey: row.storage_key,
    productId: row.product_id,
    signedUrl,
    mimeType: row.file_mime_type,
  };
}

async function generateSignedUrl(storageKey: string): Promise<string> {
  // Interface only — no credentials exposed
  if (config.storage.provider === 'mock' || !config.storage.secretKey) {
    const sig = hmacSha256(config.download.tokenSecret, storageKey + Date.now());
    return `https://storage.mock.local/${storageKey}?sig=${sig.slice(0, 16)}&expires=${Date.now() + config.storage.signedUrlTtlSeconds * 1000}`;
  }
  // Real providers (S3, GCS) would be implemented here without exposing keys
  throw new Error('Storage provider not fully configured — use mock for development');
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
