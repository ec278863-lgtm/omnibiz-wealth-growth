import { v4 as uuidv4 } from 'uuid';
import { query, withTransaction } from '../../db/client';
import { Product, ProductStatus, ProductType, AuthContext } from '../../types';
import { config } from '../../config';
import { validateMinPrice } from '../../utils/money';
import { generateSlug, sha256 } from '../../utils/crypto';
import { logger } from '../../utils/logger';

export interface CreateProductInput {
  previewUrl?: string;
  title: string;
  description: string;
  shortDescription?: string;
  type: ProductType;
  categoryId?: string;
  tags?: string[];
  priceMinor: number;
  currency: string;
  licenceText?: string;
  downloadLimit?: number;
  metadata?: Record<string, unknown>;
}

export interface UpdateProductInput {
  previewUrl?: string;
  title?: string;
  description?: string;
  shortDescription?: string;
  type?: ProductType;
  categoryId?: string;
  tags?: string[];
  priceMinor?: number;
  currency?: string;
  licenceText?: string;
  downloadLimit?: number;
  metadata?: Record<string, unknown>;
}

function rowToProduct(row: any): Product {
  return {
    id: row.id,
    sellerId: row.seller_id,
    title: row.title,
    slug: row.slug,
    description: row.description,
    shortDescription: row.short_description,
    type: row.type,
    categoryId: row.category_id,
    tags: row.tags || [],
    priceMinor: row.price_minor,
    currency: row.currency,
    status: row.status,
    previewUrl: row.preview_url,
    licenceText: row.licence_text,
    fileHashSha256: row.file_hash_sha256,
    fileSizeBytes: row.file_size_bytes ? Number(row.file_size_bytes) : undefined,
    fileMimeType: row.file_mime_type,
    storageKey: row.storage_key,
    downloadLimit: row.download_limit,
    metadata: row.metadata || {},
    rejectionReason: row.rejection_reason,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createProduct(
  auth: AuthContext,
  input: CreateProductInput
): Promise<Product> {
  validateMinPrice(input.priceMinor, input.currency, config.commission);

  if (!config.commission.supportedCurrencies.includes(input.currency)) {
    throw new Error(`Unsupported currency: ${input.currency}`);
  }

  const id = uuidv4();
  const slug = generateSlug(input.title);

  const result = await query(
    `INSERT INTO products (
      id, seller_id, title, slug, description, short_description, type,
      category_id, tags, price_minor, currency, status, licence_text,
      download_limit, metadata, preview_url
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'draft',$12,$13,$14,$15)
    RETURNING *`,
    [
      id,
      auth.userId,
      input.title,
      slug,
      input.description,
      input.shortDescription || null,
      input.type,
      input.categoryId || null,
      input.tags || [],
      input.priceMinor,
      input.currency,
      input.licenceText || null,
      input.downloadLimit ?? config.download.defaultLimit,
      JSON.stringify(input.metadata || {}),
      input.previewUrl || null,
    ]
  );

  logger.info('Product created', { productId: id, sellerId: auth.userId });
  return rowToProduct(result.rows[0]);
}

export async function updateProduct(
  auth: AuthContext,
  productId: string,
  input: UpdateProductInput
): Promise<Product> {
  const existing = await getProductById(productId);
  if (!existing) throw new Error('Product not found');
  if (existing.sellerId !== auth.userId && !auth.roles.includes('admin')) {
    throw new Error('Not authorized to update this product');
  }
  if (['approved', 'suspended'].includes(existing.status) && !auth.roles.includes('admin')) {
    // Price/content changes on live products require re-review
    if (input.priceMinor !== undefined || input.description !== undefined || input.title !== undefined) {
      // Will set status back to pending_review below if needed
    }
  }

  if (input.priceMinor !== undefined) {
    validateMinPrice(input.priceMinor, input.currency || existing.currency, config.commission);
  }

  const fields: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  const map: Record<string, unknown> = {
    title: input.title,
    description: input.description,
    short_description: input.shortDescription,
    type: input.type,
    category_id: input.categoryId,
    tags: input.tags,
    price_minor: input.priceMinor,
    currency: input.currency,
    licence_text: input.licenceText,
    preview_url: input.previewUrl,
    download_limit: input.downloadLimit,
  };

  for (const [col, val] of Object.entries(map)) {
    if (val !== undefined) {
      fields.push(`${col} = $${idx++}`);
      values.push(val);
    }
  }

  if (input.metadata !== undefined) {
    fields.push(`metadata = $${idx++}`);
    values.push(JSON.stringify(input.metadata));
  }

  // Re-submit for review if significant change on approved product
  if (existing.status === 'approved' && !auth.roles.includes('admin')) {
    fields.push(`status = $${idx++}`);
    values.push('pending_review');
  }

  fields.push(`updated_at = NOW()`);
  values.push(productId);

  const result = await query(
    `UPDATE products SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`,
    values
  );

  return rowToProduct(result.rows[0]);
}

/** Removes private fields before a product is shown to the public. */
export function toPublicProduct(p: Product) {
  const { storageKey, fileHashSha256, rejectionReason, metadata, ...rest } = p;
  const raw = (metadata as { benefits?: unknown }).benefits;
  const benefits = Array.isArray(raw)
    ? raw.filter((b): b is string => typeof b === 'string').slice(0, 3).map((b) => b.slice(0, 80))
    : [];
  return { ...rest, benefits };
}

export async function getProductById(id: string): Promise<Product | null> {
  const result = await query('SELECT * FROM products WHERE id = $1', [id]);
  return result.rows[0] ? rowToProduct(result.rows[0]) : null;
}

export async function getProductBySlug(sellerId: string, slug: string): Promise<Product | null> {
  const result = await query(
    'SELECT * FROM products WHERE seller_id = $1 AND slug = $2',
    [sellerId, slug]
  );
  return result.rows[0] ? rowToProduct(result.rows[0]) : null;
}

export async function listSellerProducts(
  sellerId: string,
  status?: ProductStatus
): Promise<Product[]> {
  let sql = 'SELECT * FROM products WHERE seller_id = $1';
  const params: unknown[] = [sellerId];
  if (status) {
    sql += ' AND status = $2';
    params.push(status);
  }
  sql += ' ORDER BY created_at DESC';
  const result = await query(sql, params);
  return result.rows.map(rowToProduct);
}

export async function submitForReview(auth: AuthContext, productId: string): Promise<Product> {
  const product = await getProductById(productId);
  if (!product) throw new Error('Product not found');
  if (product.sellerId !== auth.userId) throw new Error('Not authorized');
  if (product.status !== 'draft' && product.status !== 'rejected') {
    throw new Error(`Cannot submit product in status ${product.status}`);
  }
  if (!product.storageKey && !product.fileHashSha256) {
    throw new Error('Product must have an uploaded file before submission');
  }

  const result = await query(
    `UPDATE products SET status = 'pending_review', updated_at = NOW() WHERE id = $1 RETURNING *`,
    [productId]
  );
  logger.info('Product submitted for review', { productId });
  return rowToProduct(result.rows[0]);
}

export async function setProductFile(
  auth: AuthContext,
  productId: string,
  storageKey: string,
  fileHashSha256: string,
  fileSizeBytes: number,
  fileMimeType: string
): Promise<Product> {
  const product = await getProductById(productId);
  if (!product) throw new Error('Product not found');
  if (product.sellerId !== auth.userId && !auth.roles.includes('admin')) {
    throw new Error('Not authorized');
  }
  // A seller may only attach files stored under their own prefix.
  if (!storageKey.startsWith(`sellers/${product.sellerId}/`) || storageKey.includes('..')) {
    throw new Error('Not authorized to use this storage key');
  }

  // Duplicate content check by hash
  const dup = await query(
    `SELECT id FROM products WHERE file_hash_sha256 = $1 AND id != $2 AND status IN ('approved','pending_review') LIMIT 1`,
    [fileHashSha256, productId]
  );
  if (dup.rows.length > 0) {
    logger.warn('Possible duplicate content detected', { productId, hash: fileHashSha256, existing: dup.rows[0].id });
  }

  const result = await query(
    `UPDATE products SET storage_key = $1, file_hash_sha256 = $2, file_size_bytes = $3,
     file_mime_type = $4,
     status = CASE WHEN status = 'approved' THEN 'pending_review' ELSE status END, updated_at = NOW() WHERE id = $5 RETURNING *`,
    [storageKey, fileHashSha256, fileSizeBytes, fileMimeType, productId]
  );
  return rowToProduct(result.rows[0]);
}

export async function searchProducts(opts: {
  query?: string;
  categoryId?: string;
  tags?: string[];
  currency?: string;
  minPrice?: number;
  maxPrice?: number;
  sellerId?: string;
  type?: string;
  sort?: 'newest' | 'price_asc' | 'price_desc';
  limit?: number;
  offset?: number;
}): Promise<{ products: Product[]; total: number }> {
  const conditions: string[] = [`status = 'approved'`];
  const params: unknown[] = [];
  let idx = 1;

  if (opts.query) {
    conditions.push(`(title ILIKE $${idx} OR description ILIKE $${idx})`);
    params.push(`%${opts.query}%`);
    idx++;
  }
  if (opts.categoryId) {
    conditions.push(`category_id = $${idx++}`);
    params.push(opts.categoryId);
  }
  if (opts.tags && opts.tags.length) {
    conditions.push(`tags && $${idx++}`);
    params.push(opts.tags);
  }
  if (opts.currency) {
    conditions.push(`currency = $${idx++}`);
    params.push(opts.currency);
  }
  if (opts.minPrice !== undefined) {
    conditions.push(`price_minor >= $${idx++}`);
    params.push(opts.minPrice);
  }
  if (opts.maxPrice !== undefined) {
    conditions.push(`price_minor <= $${idx++}`);
    params.push(opts.maxPrice);
  }

  if (opts.sellerId) {
    conditions.push(`seller_id = $${idx++}`);
    params.push(opts.sellerId);
  }
  if (opts.type) {
    conditions.push(`type = $${idx++}`);
    params.push(opts.type);
  }

  const where = conditions.join(' AND ');
  // Fixed list: user input never reaches ORDER BY.
  const order = {
    newest: 'published_at DESC NULLS LAST, id',
    price_asc: 'price_minor ASC, id',
    price_desc: 'price_minor DESC, id',
  }[opts.sort ?? 'newest'];
  const limit = opts.limit ?? 20;
  const offset = opts.offset ?? 0;

  const countResult = await query(`SELECT COUNT(*)::int AS total FROM products WHERE ${where}`, params);
  const total = countResult.rows[0].total;

  params.push(limit, offset);
  const result = await query(
    `SELECT * FROM products WHERE ${where} ORDER BY ${order} LIMIT $${idx++} OFFSET $${idx}`,
    params
  );

  return { products: result.rows.map(rowToProduct), total };
}

export async function moderateProduct(
  auth: AuthContext,
  productId: string,
  decision: 'approve' | 'reject' | 'suspend',
  reason?: string
): Promise<Product> {
  if (!auth.roles.includes('admin') && !auth.roles.includes('moderator')) {
    throw new Error('Not authorized to moderate');
  }

  const target = await getProductById(productId);
  if (target && target.sellerId === auth.userId) {
    throw new Error('Not authorized to moderate your own product');
  }

  if (decision === 'approve') {
    const current = target;
    if (current && current.status !== 'pending_review') {
      throw new Error('Only products pending review can be approved');
    }
  }

  const statusMap: Record<string, ProductStatus> = {
    approve: 'approved',
    reject: 'rejected',
    suspend: 'suspended',
  };
  const status = statusMap[decision];
  const publishedAt = decision === 'approve' ? new Date() : null;

  const result = await query(
    `UPDATE products SET status = $1, rejection_reason = $2, published_at = COALESCE($3, published_at), updated_at = NOW()
     WHERE id = $4 RETURNING *`,
    [status, reason || null, publishedAt, productId]
  );
  if (!result.rows[0]) throw new Error('Product not found');

  logger.info('Product moderated', { productId, decision, reviewer: auth.userId });
  return rowToProduct(result.rows[0]);
}
