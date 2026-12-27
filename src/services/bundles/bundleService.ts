import { randomUUID } from 'crypto';
import { query, withTransaction } from '../../db/client';
import { AuthContext, Product } from '../../types';
import { config } from '../../config';
import { calculateCommission, validateMinPrice } from '../../utils/money';
import { getProductById } from '../products/productService';
import { Tier } from './pricing';

const { breakEven } = require('../../../public/breakeven.js');

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

async function ownedApproved(sellerId: string, productId: string): Promise<Product> {
  const p = await getProductById(productId);
  if (!p) throw fail(404, 'Product not found');
  if (p.sellerId !== sellerId) throw fail(403, 'You can only use your own products');
  if (p.status !== 'approved') throw fail(400, `Product "${p.title}" is not approved`);
  return p;
}

export async function createBundle(
  auth: AuthContext,
  input: { title: string; priceMinor: number; items: { productId: string; isGift?: boolean }[] }
) {
  if (new Set(input.items.map((i) => i.productId)).size !== input.items.length) {
    throw fail(400, 'A product can appear only once in a bundle');
  }
  const products = await Promise.all(input.items.map((i) => ownedApproved(auth.userId, i.productId)));
  const currency = products[0].currency;
  if (products.some((p) => p.currency !== currency)) throw fail(400, 'All products must use one currency');
  const listTotal = products.reduce((sum, p, i) => sum + (input.items[i].isGift ? 0 : p.priceMinor), 0);
  if (listTotal === 0) throw fail(400, 'A bundle needs at least one paid product');
  validateMinPrice(input.priceMinor, currency, config.commission);
  if (input.priceMinor > listTotal) throw fail(400, 'Bundle price cannot be above the separate prices');

  const id = randomUUID();
  await withTransaction(async (client) => {
    await client.query(
      'INSERT INTO bundles (id, seller_id, title, price_minor, currency) VALUES ($1,$2,$3,$4,$5)',
      [id, auth.userId, input.title, input.priceMinor, currency]
    );
    for (const item of input.items) {
      await client.query('INSERT INTO bundle_items (bundle_id, product_id, is_gift) VALUES ($1,$2,$3)',
        [id, item.productId, item.isGift ?? false]);
    }
  });
  return getBundle(id);
}

/** A bundle is available only while every product is approved and the saving claim stays true. */
export async function getBundle(id: string) {
  const res = await query('SELECT * FROM bundles WHERE id = $1', [id]);
  const b = res.rows[0];
  if (!b) throw fail(404, 'Bundle not found');
  const rows = await query(
    `SELECT p.id, p.title, p.price_minor, p.currency, p.status, p.seller_id, p.current_file_id, i.is_gift
     FROM bundle_items i JOIN products p ON p.id = i.product_id
     WHERE i.bundle_id = $1 ORDER BY i.is_gift, p.title, p.id`,
    [id]
  );
  const items = rows.rows.map((r) => ({
    productId: r.id as string, title: r.title as string, listPriceMinor: r.price_minor as number,
    isGift: r.is_gift as boolean,
  }));
  const listTotalMinor = items.filter((i) => !i.isGift).reduce((a, i) => a + i.listPriceMinor, 0);
  const available = Boolean(b.status === 'approved' && b.price_minor <= listTotalMinor &&
    rows.rows.every((r) => r.status === 'approved' && r.current_file_id && r.currency === b.currency && r.seller_id === b.seller_id));
  return {
    id: b.id as string, sellerId: b.seller_id as string, title: b.title as string,
    priceMinor: b.price_minor as number, currency: b.currency as string, status: b.status as string,
    items, listTotalMinor, savingsMinor: Math.max(0, listTotalMinor - b.price_minor),
    giftValueMinor: items.filter((i) => i.isGift).reduce((a, i) => a + i.listPriceMinor, 0),
    available,
  };
}

/** Approved bundles that can be bought right now, optionally for one seller or containing one product. */
export async function listPublicBundles(filter: { sellerId?: string; productId?: string }) {
  const res = await query(
    `SELECT b.id FROM bundles b
     WHERE b.status = 'approved' AND ($1::uuid IS NULL OR b.seller_id = $1)
       AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM bundle_items i WHERE i.bundle_id = b.id AND i.product_id = $2))
     ORDER BY b.created_at DESC LIMIT 12`,
    [filter.sellerId ?? null, filter.productId ?? null]
  );
  return (await Promise.all(res.rows.map((r) => getBundle(r.id)))).filter((b) => b.available);
}

export async function listSellerBundles(sellerId: string) {
  const res = await query('SELECT id FROM bundles WHERE seller_id = $1 ORDER BY created_at DESC', [sellerId]);
  return Promise.all(res.rows.map((r) => getBundle(r.id)));
}

export async function moderateBundle(id: string, decision: 'approve' | 'reject', reviewerId?: string) {
  if (reviewerId && (await getBundle(id)).sellerId === reviewerId) throw fail(403, 'You cannot moderate your own bundle');
  const res = await query(
    `UPDATE bundles SET status = $1, updated_at = NOW() WHERE id = $2 AND status = 'pending_review' RETURNING id`,
    [decision === 'approve' ? 'approved' : 'rejected', id]
  );
  if (!res.rowCount) throw fail(400, 'Only bundles pending review can be moderated');
  return getBundle(id);
}

export async function archiveBundle(auth: AuthContext, id: string) {
  const res = await query(
    `UPDATE bundles SET status = 'archived', updated_at = NOW() WHERE id = $1 AND seller_id = $2 RETURNING id`,
    [id, auth.userId]
  );
  if (!res.rowCount) throw fail(404, 'Bundle not found');
}

/** Compares what the seller keeps from the bundle with selling the paid items separately. */
export async function bundleProfit(
  auth: AuthContext,
  id: string,
  costs: { otherCostMinor: number; refundBps: number }
) {
  const bundle = await getBundle(id);
  if (bundle.sellerId !== auth.userId) throw fail(403, 'Not your bundle');
  const run = (price: number, otherCost: number) => breakEven({
    price, otherCost, refundBps: costs.refundBps,
    commissionBps: config.commission.platformCommissionBps,
  });
  const inBundle = run(bundle.priceMinor, costs.otherCostMinor);
  const separate = bundle.items.filter((i) => !i.isGift)
    .reduce((a, i) => a + run(i.listPriceMinor, 0).contribution, 0);
  return {
    currency: bundle.currency,
    commissionMinor: calculateCommission(bundle.priceMinor, config.commission.platformCommissionBps).platformFeeMinor,
    keptPerBundleMinor: inBundle.contribution,
    keptSellingSeparatelyMinor: separate,
    differenceMinor: inBundle.contribution - separate,
    breakEvenCpaMinor: inBundle.breakEvenCpa,
    profitable: inBundle.contribution > 0,
    note: 'Assumes a buyer would otherwise buy every paid item separately, which may not happen.',
  };
}

export async function getTiers(productId: string): Promise<Tier[]> {
  const res = await query(
    'SELECT min_quantity, discount_bps FROM quantity_tiers WHERE product_id = $1 ORDER BY min_quantity',
    [productId]
  );
  return res.rows.map((r) => ({ minQuantity: r.min_quantity, discountBps: r.discount_bps }));
}

export async function setTiers(auth: AuthContext, productId: string, tiers: Tier[]) {
  const product = await ownedApproved(auth.userId, productId);
  if (new Set(tiers.map((t) => t.minQuantity)).size !== tiers.length) throw fail(400, 'Duplicate quantity');
  await withTransaction(async (client) => {
    await client.query('DELETE FROM quantity_tiers WHERE product_id = $1', [product.id]);
    for (const t of tiers) {
      await client.query('INSERT INTO quantity_tiers VALUES ($1,$2,$3)', [product.id, t.minQuantity, t.discountBps]);
    }
  });
  return getTiers(product.id);
}

export async function createGift(auth: AuthContext, giftProductId: string, thresholdMinor: number) {
  const p = await ownedApproved(auth.userId, giftProductId);
  const res = await query(
    `INSERT INTO gift_stacks (seller_id, gift_product_id, threshold_minor, currency)
     VALUES ($1,$2,$3,$4) RETURNING id`,
    [auth.userId, p.id, thresholdMinor, p.currency]
  );
  return { id: res.rows[0].id as string, giftProductId: p.id, thresholdMinor, currency: p.currency };
}

export async function removeGift(auth: AuthContext, id: string) {
  const res = await query('UPDATE gift_stacks SET is_active = false WHERE id = $1 AND seller_id = $2', [id, auth.userId]);
  if (!res.rowCount) throw fail(404, 'Gift offer not found');
}

/** Active offers whose gift can really be delivered. */
export async function listGifts(sellerId: string) {
  const res = await query(
    `SELECT g.id, g.threshold_minor, g.currency, p.id AS product_id, p.title, p.price_minor
     FROM gift_stacks g JOIN products p ON p.id = g.gift_product_id
     WHERE g.seller_id = $1 AND g.is_active AND p.status = 'approved' AND p.current_file_id IS NOT NULL AND p.currency = g.currency
     ORDER BY g.threshold_minor`,
    [sellerId]
  );
  return res.rows.map((r) => ({
    id: r.id as string, thresholdMinor: r.threshold_minor as number, currency: r.currency as string,
    giftProductId: r.product_id as string, title: r.title as string, valueMinor: r.price_minor as number,
  }));
}
