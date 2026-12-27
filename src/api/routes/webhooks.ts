import { Router, Request, Response } from 'express';
import { query } from '../../db/client';
import { getPaymentAdapter } from '../../adapters/payments';
import { config } from '../../config';
import { markOrderPaid } from '../../services/orders/orderService';
import { applyPaymentEvent } from '../../services/orders/paymentEvents';
import { logger } from '../../utils/logger';

const router = Router();

/**
 * Generic webhook endpoint. Provider selected by path.
 * Signature verification is mandatory before any state change.
 */
router.post('/:provider', async (req: Request, res: Response) => {
  const provider = req.params.provider as string;
  // Mock messages carry no signature, so only automated tests may send them.
  if (provider === 'mock' && config.env !== 'test') return res.status(404).json({ error: 'Unknown provider' });
  let adapter;
  try {
    adapter = getPaymentAdapter(provider);
  } catch {
    return res.status(404).json({ error: 'Unknown provider' });
  }

  // The signature covers the exact bytes received, so nothing is rebuilt from parsed data.
  const rawBody = (req as any).rawBody as string | undefined;
  if (!rawBody) return res.status(400).json({ error: 'Send a JSON body' });

  try {
    const verification = await adapter.verifyWebhook(req.headers as any, rawBody);

    if (!verification.valid) {
      logger.warn('Invalid webhook signature', { provider, error: verification.error });
      return res.status(401).json({ error: 'Invalid signature' });
    }

    // Idempotency: store event
    const existing = await query(
      'SELECT id, processed FROM webhook_events WHERE provider = $1 AND event_id = $2',
      [provider, verification.eventId]
    );
    if (existing.rows[0]?.processed) {
      logger.info('Duplicate webhook ignored', { eventId: verification.eventId });
      return res.status(200).json({ status: 'already_processed' });
    }

    await query(
      `INSERT INTO webhook_events (provider, event_id, event_type, payload, processed)
       VALUES ($1,$2,$3,$4,false)
       ON CONFLICT (provider, event_id) DO NOTHING`,
      [provider, verification.eventId, verification.eventType, JSON.stringify(verification.payload)]
    );

    let outcome = 'ok';
    const kind = verification.kind ?? 'other';
    const reference = verification.providerReference;
    if (kind !== 'other' && reference) {
      // Find payment by provider reference
      const pay = await query(
        `SELECT id, order_id, amount_minor, currency FROM payments
         WHERE (provider_reference = $1 OR idempotency_key = $1) AND provider = $2`,
        [reference, adapter.name]
      );
      const p = pay.rows[0];
      // Left unprocessed, so that a later delivery of the same message is looked at again.
      const reject = async (why: string) => {
        logger.warn('Webhook not applied', { reference, why });
        await query('UPDATE webhook_events SET processing_error = $3 WHERE provider = $1 AND event_id = $2',
          [provider, verification.eventId, why]);
        res.status(200).json({ status: why });
      };
      if (!p) return await reject('unknown_reference');

      if (kind === 'paid') {
        const matches = (amount?: number, currency?: string) => amount === p.amount_minor && currency === p.currency;
        if (!matches(verification.amountMinor, verification.currency)) return await reject('rejected_mismatch');
        if (adapter.verifyTransaction) {
          // A signed message is not enough: ask the provider what really happened.
          const t = await adapter.verifyTransaction(reference);
          if (t.status !== 'success' || t.reference !== reference || !matches(t.amountMinor, t.currency)) {
            return await reject('not_confirmed');
          }
        }
        await markOrderPaid(p.order_id, p.id, reference, verification.eventId);
      } else {
        outcome = await applyPaymentEvent(p.order_id, p.id, {
          kind, key: verification.eventId, reference, amountMinor: verification.refundMinor,
          currency: verification.currency, resolution: verification.resolution,
        });
      }
    }

    await query(
      `UPDATE webhook_events SET processed = true, processed_at = NOW()
       WHERE provider = $1 AND event_id = $2`,
      [provider, verification.eventId]
    );

    res.status(200).json({ status: outcome });
  } catch (err: any) {
    logger.error('Webhook processing error', { error: err.message, provider });
    res.status(500).json({ error: 'Processing failed' });
  }
});

export default router;
