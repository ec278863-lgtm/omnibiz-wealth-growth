import { v4 as uuidv4 } from 'uuid';
import { query, withTransaction } from '../../db/client';
import { Order, OrderItem, AuthContext, OrderStatus } from '../../types';
import { config } from '../../config';
import { calculateCommission, validateMinPrice } from '../../utils/money';
import { getProductById } from '../products/productService';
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
  productId: string;
  quantity?: number;
  referralCode?: string;
  affiliateCode?: string;
  buyerEmail: string;
  buyerName?: string;
  callbackUrl: string;
  preferredProvider?: string;
}

export async function createOrderAndInitiatePayment(
  auth: AuthContext,
  input: CreateOrderInput
): Promise<{ order: Order; item: OrderItem; paymentId: string; authorizationUrl?: string }> {
  const product = await getProductById(input.productId);
  if (!product) throw new Error('Product not found');
  if (product.status !== 'approved') throw new Error('Product is not available for purchase');
  if (product.sellerId === auth.userId) throw new Error('Cannot purchase your own product');

  validateMinPrice(product.priceMinor, product.currency, config.commission);

  const qty = input.quantity ?? 1;
  if (qty < 1 || qty > 10) throw new Error('Invalid quantity');

  const priceMinor = product.priceMinor * qty;
  const { platformFeeMinor, sellerNetMinor } = calculateCommission(
    priceMinor,
    config.commission.platformCommissionBps
  );
  const processingFeeBps = config.commission.processingFeeBpsByProvider['mock'] || 0;
  const processingFeeMinor = Math.round((priceMinor * processingFeeBps) / 10000); // illustrative

  const orderId = uuidv4();
  const itemId = uuidv4();
  const paymentId = uuidv4();
  // Paystack references allow only letters, digits, '-', '.' and '='
  const idempotencyKey = `ord-${orderId}`;
  const adapter = getPaymentAdapter(input.preferredProvider);

  const order = await withTransaction(async (client) => {
    const orderRes = await client.query(
      `INSERT INTO orders (
        id, buyer_id, status, currency, subtotal_minor, platform_fee_minor,
        processing_fee_minor, total_minor, seller_net_minor, referral_code, affiliate_code
      ) VALUES ($1,$2,'awaiting_payment',$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        orderId,
        auth.userId,
        product.currency,
        priceMinor,
        platformFeeMinor,
        processingFeeMinor,
        priceMinor, // buyer pays product price; fees are internal split
        sellerNetMinor,
        input.referralCode || null,
        input.affiliateCode || null,
      ]
    );

    await client.query(
      `INSERT INTO order_items (
        id, order_id, product_id, seller_id, title, price_minor, currency,
        quantity, platform_commission_bps, platform_fee_minor, seller_net_minor
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        itemId,
        orderId,
        product.id,
        product.sellerId,
        product.title,
        product.priceMinor,
        product.currency,
        qty,
        config.commission.platformCommissionBps,
        platformFeeMinor,
        sellerNetMinor,
      ]
    );

    await client.query(
      `INSERT INTO payments (
        id, order_id, provider, status, amount_minor, currency, idempotency_key
      ) VALUES ($1,$2,$3,'initiated',$4,$5,$6)`,
      [paymentId, orderId, adapter.name, priceMinor, product.currency, idempotencyKey]
    );

    return rowToOrder(orderRes.rows[0]);
  });

  const init = await adapter.initiatePayment({
    orderId,
    amountMinor: priceMinor,
    currency: product.currency,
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

  const item: OrderItem = {
    id: itemId,
    orderId,
    productId: product.id,
    sellerId: product.sellerId,
    title: product.title,
    priceMinor: product.priceMinor,
    currency: product.currency,
    quantity: qty,
    platformCommissionBps: config.commission.platformCommissionBps,
    platformFeeMinor,
    sellerNetMinor,
  };

  logger.info('Order created', { orderId, paymentId, provider: adapter.name });
  return { order, item, paymentId, authorizationUrl: init.authorizationUrl };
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
    if (orderRes.rows[0].status === 'paid' || orderRes.rows[0].status === 'fulfilled') {
      logger.info('Order already paid, skipping', { orderId });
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

    for (const item of items.rows) {
      await recordSale({
        orderId,
        paymentId,
        sellerId: item.seller_id,
        productId: item.product_id,
        grossMinor: item.price_minor * item.quantity,
        platformFeeMinor: item.platform_fee_minor,
        processingFeeMinor: order.processing_fee_minor,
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
      }, client);
    }

    await client.query(
      `UPDATE orders SET status = 'fulfilled', fulfilled_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [orderId]
    );
  });

  logger.info('Order marked paid and fulfilled', { orderId, paymentId });
}
