import { Router, Request, Response } from 'express';
import { query } from '../../db/client';
import { getPaymentAdapter } from '../../adapters/payments';
import { config } from '../../config';
import { markOrderPaid } from '../../services/orders/orderService';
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

    if (verification.status === 'success' && verification.providerReference) {
      // Find payment by provider reference
      const pay = await query(
        `SELECT id, order_id, amount_minor, currency FROM payments
         WHERE (provider_reference = $1 OR idempotency_key = $1) AND provider = $2`,
        [verification.providerReference, adapter.name]
      );
      const p = pay.rows[0];
      if (p && (p.amount_minor !== verification.amountMinor || p.currency !== verification.currency)) {
        logger.warn('Webhook amount or currency mismatch', { ref: verification.providerReference });
        await query(
          `UPDATE webhook_events SET processing_error = 'amount_or_currency_mismatch'
           WHERE provider = $1 AND event_id = $2`,
          [provider, verification.eventId]
        );
        return res.status(200).json({ status: 'rejected_mismatch' });
      }
      if (p) {
        await markOrderPaid(
          pay.rows[0].order_id,
          pay.rows[0].id,
          verification.providerReference,
          verification.eventId
        );
      } else {
        logger.warn('Payment not found for webhook', { ref: verification.providerReference });
      }
    }

    await query(
      `UPDATE webhook_events SET processed = true, processed_at = NOW()
       WHERE provider = $1 AND event_id = $2`,
      [provider, verification.eventId]
    );

    res.status(200).json({ status: 'ok' });
  } catch (err: any) {
    logger.error('Webhook processing error', { error: err.message, provider });
    await query(
      `UPDATE webhook_events SET processing_error = $1 WHERE provider = $2 AND event_id = $3`,
      [err.message, provider, (req.body as any)?.event_id || 'unknown']
    ).catch(() => {});
    res.status(500).json({ error: 'Processing failed' });
  }
});

export default router;
