import { randomUUID as uuidv4 } from 'crypto';
import { query, withTransaction } from '../../db/client';
import { Order, OrderItem, AuthContext, OrderStatus } from '../../types';
import { config } from '../../config';
import { calculateCommission, multiplyBps, validateMinPrice } from '../../utils/money';
import { getProductById } from '../products/productService';
import { getBundle, getTiers, listGifts } from '../bundles/bundleService';
import { allocate, tierUnitPrice } from '../bundles/pricing';
import { crossesDemoBoundary } from '../auth/authService';
import { getPaymentAdapter } from '../../adapters/payments';
import { recordSale } from '../ledger/ledgerService';
import { createEntitlement } from '../delivery/deliveryService';
import { logger } from '../../utils/logger';

function rowToOrder(row: any): Order {
  return {
    id: row.id,
    buyerId: row.buyer_id,
    status: row.status,
    currency: row.currency,
    subtotalMinor: row.subtotal_minor,
    platformFeeMinor: row.platform_fee_minor,
    processingFeeMinor: row.processing_fee_minor,
    totalMinor: row.total_minor,
    sellerNetMinor: row.seller_net_minor,
    referralCode: row.referral_code,
    affiliateCode: row.affiliate_code,
    metadata: row.metadata || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    paidAt: row.paid_at,
    fulfilledAt: row.fulfilled_at,
  };
}

export interface CreateOrderInput {
  productId?: string;
  bundleId?: string;
  quantity?: number;
  referralCode?: string;
  affiliateCode?: string;
  buyerEmail: string;
  buyerName?: string;
  callbackUrl: string;
  preferredProvider?: string;
}

interface Line { productId: string; title: string; unitMinor: number; quantity: number; isGift: boolean }

/** Works out the order lines on the server. Client prices are never used. */
async function buildLines(buyerId: string, input: CreateOrderInput) {
  let sellerId: string, currency: string, lines: Line[];

  if (input.bundleId) {
    const bundle = await getBundle(input.bundleId);
    if (!bundle.available) throw new Error('Bundle is not available for purchase');
    ({ sellerId, currency } = bundle);
    const paid = bundle.items.filter((i) => !i.isGift);
    const parts = allocate(bundle.priceMinor, paid.map((i) => i.listPriceMinor));
    lines = bundle.items.map((i) => ({
      productId: i.productId, title: i.title, quantity: 1, isGift: i.isGift,
      unitMinor: i.isGift ? 0 : parts[paid.indexOf(i)],
    }));
  } else {
    const product = await getProductById(input.productId!);
    if (!product) throw new Error('Product not found');
    const ready = await query('SELECT 1 FROM products WHERE id = $1 AND current_file_id IS NOT NULL', [product.id]);
    if (product.status !== 'approved' || !ready.rowCount) throw new Error('Product is not available for purchase');
    const quantity = input.quantity ?? 1;
    if (quantity < 1 || quantity > 10) throw new Error('Invalid quantity');
    ({ sellerId, currency } = product);
    const unitMinor = tierUnitPrice(product.priceMinor, quantity, await getTiers(product.id));
    validateMinPrice(unitMinor, currency, config.commission);
    lines = [{ productId: product.id, title: product.title, quantity, unitMinor, isGift: false }];
  }

  if (sellerId === buyerId) throw new Error('Cannot purchase your own product');
  if (await crossesDemoBoundary(buyerId, sellerId)) {
    throw new Error('Demo accounts and real accounts cannot trade with each other');
  }
  const subtotal = lines.reduce((a, l) => a + l.unitMinor * l.quantity, 0);

  for (const offer of await listGifts(sellerId)) {
    if (offer.currency === currency && subtotal >= offer.thresholdMinor &&
        !lines.some((l) => l.productId === offer.giftProductId)) {
      lines.push({ productId: offer.giftProductId, title: offer.title, quantity: 1, unitMinor: 0, isGift: true });
    }
  }
  return { sellerId, currency, lines, subtotal };
}

export async function createOrderAndInitiatePayment(
  auth: AuthContext,
  input: CreateOrderInput
): Promise<{ order: Order; item: OrderItem; items: OrderItem[]; paymentId: string; authorizationUrl?: string }> {
  const { sellerId, currency, lines, subtotal: priceMinor } = await buildLines(auth.userId, input);
  const orderId = uuidv4();
  const bps = config.commission.platformCommissionBps;
  const items: OrderItem[] = lines.map((l) => ({
    id: uuidv4(), orderId, sellerId, currency, productId: l.productId, title: l.title,
    priceMinor: l.unitMinor, quantity: l.quantity, isGift: l.isGift, platformCommissionBps: bps,
    ...calculateCommission(l.unitMinor * l.quantity, bps),
  }));
  const platformFeeMinor = items.reduce((a, i) => a + i.platformFeeMinor, 0);
  const sellerNetMinor = items.reduce((a, i) => a + i.sellerNetMinor, 0);

  const processingFeeBps = config.commission.processingFeeBpsByProvider['mock'] || 0;
  const processingFeeMinor = multiplyBps(priceMinor, processingFeeBps); // illustrative

  const paymentId = uuidv4();
  // Paystack references allow only letters, digits, '-', '.' and '='
  const idempotencyKey = `ord-${orderId}`;
  const adapter = getPaymentAdapter(input.preferredProvider);

  const order = await withTransaction(async (client) => {
    const orderRes = await client.query(
      `INSERT INTO orders (
        id, buyer_id, status, currency, subtotal_minor, platform_fee_minor,
        processing_fee_minor, total_minor, seller_net_minor, referral_code, affiliate_code, bundle_id
      ) VALUES ($1,$2,'awaiting_payment',$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [
        orderId,
        auth.userId,
        currency,
        priceMinor,
        platformFeeMinor,
        processingFeeMinor,
        priceMinor, // buyer pays product price; fees are internal split
        sellerNetMinor,
        input.referralCode || null,
        input.affiliateCode || null,
        input.bundleId || null,
      ]
    );

    for (const i of items) {
      await client.query(
        `INSERT INTO order_items (
          id, order_id, product_id, seller_id, title, price_minor, currency,
          quantity, platform_commission_bps, platform_fee_minor, seller_net_minor, is_gift, file_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,
          (SELECT current_file_id FROM products WHERE id = $3))`,
        [i.id, orderId, i.productId, sellerId, i.title, i.priceMinor, currency,
          i.quantity, bps, i.platformFeeMinor, i.sellerNetMinor, i.isGift]
      );
    }

    await client.query(
      `INSERT INTO payments (
        id, order_id, provider, status, amount_minor, currency, idempotency_key
      ) VALUES ($1,$2,$3,'initiated',$4,$5,$6)`,
      [paymentId, orderId, adapter.name, priceMinor, currency, idempotencyKey]
    );

    return rowToOrder(orderRes.rows[0]);
  });

  const init = await adapter.initiatePayment({
    orderId,
    amountMinor: priceMinor,
    currency,
    email: input.buyerEmail,
    customerName: input.buyerName,
    callbackUrl: input.callbackUrl,
    idempotencyKey,
    platformFeeMinor,
  });

  if (!init.success) {
    await query(`UPDATE payments SET status = 'failed', updated_at = NOW() WHERE id = $1`, [paymentId]);
    await query(`UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [orderId]);
    throw Object.assign(new Error('Payment could not be started'), { status: 502 });
  }

  if (init.providerReference) {
    await query(
      `UPDATE payments SET provider = $1, provider_reference = $2, status = 'pending', updated_at = NOW() WHERE id = $3`,
      [adapter.name, init.providerReference, paymentId]
    );
  }

  logger.info('Order created', { orderId, paymentId, provider: adapter.name });
  return { order, item: items[0], items, paymentId, authorizationUrl: init.authorizationUrl };
}

export async function getOrderById(id: string): Promise<Order | null> {
  const result = await query('SELECT * FROM orders WHERE id = $1', [id]);
  return result.rows[0] ? rowToOrder(result.rows[0]) : null;
}

export async function listBuyerOrders(buyerId: string): Promise<Order[]> {
  const result = await query(
    'SELECT * FROM orders WHERE buyer_id = $1 ORDER BY created_at DESC',
    [buyerId]
  );
  return result.rows.map(rowToOrder);
}

/**
 * Process successful payment (called from webhook handler after verification).
 */
export async function markOrderPaid(
  orderId: string,
  paymentId: string,
  providerReference: string,
  webhookEventId: string
): Promise<void> {
  await withTransaction(async (client) => {
    // Idempotency: skip if already paid
    const orderRes = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    if (!orderRes.rows[0]) throw new Error('Order not found');
    // Only an unpaid order can become paid. A repeat or late message never revives
    // a refunded, cancelled or disputed order.
    const status = orderRes.rows[0].status;
    if (status !== 'pending' && status !== 'awaiting_payment') {
      logger.warn('Payment success ignored for this order state; check it by hand', { orderId, status });
      return;
    }

    await client.query(
      `UPDATE payments SET status = 'success', provider_reference = $1, webhook_event_id = $2,
       confirmed_at = NOW(), updated_at = NOW() WHERE id = $3`,
      [providerReference, webhookEventId, paymentId]
    );

    await client.query(
      `UPDATE orders SET status = 'paid', paid_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [orderId]
    );

    // Fetch items for ledger + entitlements
    const items = await client.query('SELECT * FROM order_items WHERE order_id = $1', [orderId]);
    const order = orderRes.rows[0];

    for (const [index, item] of items.rows.entries()) {
      await recordSale({
        orderId,
        paymentId,
        sellerId: item.seller_id,
        productId: item.product_id,
        grossMinor: item.price_minor * item.quantity,
        platformFeeMinor: item.platform_fee_minor,
        processingFeeMinor: index === 0 ? order.processing_fee_minor : 0,
        sellerNetMinor: item.seller_net_minor,
        currency: item.currency,
        reference: providerReference,
      }, client);

      // Create download entitlement
      const product = await client.query('SELECT download_limit FROM products WHERE id = $1', [item.product_id]);
      const limit = product.rows[0]?.download_limit ?? 5;
      await createEntitlement({
        orderId,
        orderItemId: item.id,
        productId: item.product_id,
        buyerId: order.buyer_id,
        downloadLimit: limit,
        fileId: item.file_id,
      }, client);
    }

    await client.query(
      `UPDATE orders SET status = 'fulfilled', fulfilled_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [orderId]
    );
  });

  logger.info('Order marked paid and fulfilled', { orderId, paymentId });
}
