/**
 * What a refund or dispute does to an order:
 *  - refund or dispute under way: downloads are on hold;
 *  - refund done (full or partial), or chargeback: downloads are revoked and the ledger gets
 *    compensating entries;
 *  - refund failed: the hold is lifted;
 *  - dispute closed any other way: stays on hold until a person checks it.
 */
import { withTransaction } from '../../db/client';
import { PaymentEventKind } from '../../adapters/payments';
import { recordRefund } from '../ledger/ledgerService';
import { logger } from '../../utils/logger';

export interface PaymentEvent {
  kind: PaymentEventKind; key: string; reference: string;
  amountMinor?: number; currency?: string; resolution?: string;
}

export async function applyPaymentEvent(orderId: string, paymentId: string, event: PaymentEvent): Promise<string> {
  return withTransaction(async (client) => {
    const order = (await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId])).rows[0];
    if (!order) throw new Error('Order not found');
    const closed = order.status === 'refunded' || order.status === 'chargeback';

    if (event.kind === 'refund_pending' || event.kind === 'refund_failed') {
      if (!closed) {
        await client.query('UPDATE orders SET refund_pending = $2, updated_at = NOW() WHERE id = $1',
          [orderId, event.kind === 'refund_pending']);
      }
      return 'ok';
    }
    const chargeback = event.kind === 'dispute_resolved' && event.resolution === 'merchant-accepted';
    if (event.kind === 'dispute_opened' || (event.kind === 'dispute_resolved' && !chargeback)) {
      if (!closed) {
        await client.query('UPDATE orders SET disputed_at = COALESCE(disputed_at, NOW()), updated_at = NOW() WHERE id = $1', [orderId]);
      }
      if (event.kind === 'dispute_resolved') logger.warn('Dispute closed; downloads stay on hold until checked', { orderId });
      return 'ok';
    }
    if (event.kind !== 'refunded' && !chargeback) return 'ignored';

    const total: number = order.total_minor;
    const amount = event.amountMinor ?? (chargeback ? total : undefined);
    if (amount === undefined || amount > total || (event.currency && event.currency !== order.currency)) {
      // Something does not add up: hold the downloads and leave the books for a person.
      await client.query('UPDATE orders SET refund_pending = true WHERE id = $1', [orderId]);
      logger.warn('Refund amount or currency does not match the order', { orderId });
      return 'rejected_mismatch';
    }

    const done = await client.query('SELECT COALESCE(SUM(amount_minor), 0)::bigint AS n FROM order_refunds WHERE order_id = $1', [orderId]);
    const before = Number(done.rows[0].n);
    const applied = Math.min(amount, total - before);
    const kind = chargeback ? 'chargeback' : 'refund';
    const added = await client.query(
      `INSERT INTO order_refunds (order_id, event_key, kind, amount_minor) VALUES ($1,$2,$3,$4)
       ON CONFLICT (order_id, event_key) DO NOTHING`, [orderId, event.key, kind, applied]);
    if (!added.rowCount) return 'already_processed';

    const status = chargeback || order.status === 'chargeback' ? 'chargeback'
      : before + applied >= total ? 'refunded' : 'partially_refunded';
    await client.query('UPDATE orders SET status = $2, refund_pending = false, updated_at = NOW() WHERE id = $1', [orderId, status]);
    await client.query('UPDATE payments SET status = $2, updated_at = NOW() WHERE id = $1', [paymentId, status]);
    await client.query(
      'UPDATE download_entitlements SET revoked_at = COALESCE(revoked_at, NOW()), token_hash = NULL WHERE order_id = $1', [orderId]);

    // An order that was never paid has no sale to reverse.
    if (order.paid_at && applied > 0) {
      // Cumulative rounding, so that parts of a refund add up to exactly the commission.
      const share = (refunded: number) => Number((BigInt(order.platform_fee_minor) * BigInt(refunded)) / BigInt(total));
      const fee = share(before + applied) - share(before);
      const seller = (await client.query('SELECT seller_id FROM order_items WHERE order_id = $1 LIMIT 1', [orderId])).rows[0];
      await recordRefund({
        orderId, paymentId, sellerId: seller.seller_id, amountMinor: applied - fee, platformFeeReversalMinor: fee,
        currency: order.currency, reference: event.reference, kind,
      }, client);
    }
    logger.info('Order reversed', { orderId, status });
    return 'ok';
  });
}
