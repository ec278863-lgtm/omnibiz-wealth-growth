/**
 * Paystack adapter.
 * Official docs: https://paystack.com/docs/api/ (checked during build).
 * Integration status: UNVERIFIED — requires real credentials and sandbox testing.
 * Do not claim production-ready without live verification.
 */

import axios from 'axios';
import {
  PaymentAdapter,
  InitiatePaymentRequest,
  InitiatePaymentResponse,
  WebhookVerificationResult,
  RefundRequest,
  RefundResponse,
  ProviderTransaction,
} from './types';
import { config } from '../../config';
import { createHmac } from 'crypto';
import { sha256, timingSafeEqual } from '../../utils/crypto';
import { eventKind, minorUnits, referenceOf } from './events';
import { PaymentStatus } from '../../types';
import { logger } from '../../utils/logger';

const PAYSTACK_BASE = 'https://api.paystack.co';
/** How old a signed message may be, in seconds. */
const TOLERANCE = 300;
const sha512 = (secret: string, payload: string) => createHmac('sha512', secret).update(payload).digest('hex');

/**
 * Paystack signs with HMAC SHA512. The current Paystack-Signature header uses the webhook
 * signing secret (whsec_) over "t.body"; the older x-paystack-signature uses the secret key.
 * https://paystack.com/docs/payments/webhooks/
 */
export function signatureValid(headers: Record<string, string | string[] | undefined>, body: string): boolean {
  const { secretKey, webhookSecret } = config.payments.paystack;
  const current = headers['paystack-signature'];
  if (typeof current === 'string' && webhookSecret) {
    const parts = current.split(',').map((p) => p.trim().split('='));
    const t = parts.find(([k]) => k === 't')?.[1] ?? '';
    if (/^\d+$/.test(t) && Math.abs(Date.now() / 1000 - Number(t)) <= TOLERANCE) {
      const expected = sha512(webhookSecret, `${t}.${body}`);
      if (parts.some(([k, v]) => k === 'v1' && timingSafeEqual((v ?? '').split(':').pop()!, expected))) return true;
    }
  }
  const older = headers['x-paystack-signature'];
  return typeof older === 'string' && Boolean(secretKey) && timingSafeEqual(older, sha512(secretKey, body));
}

export class PaystackAdapter implements PaymentAdapter {
  readonly name = 'paystack' as const;

  isConfigured(): boolean {
    // Test mode only: live keys are refused until real-money release is approved.
    return config.payments.paystack.secretKey.startsWith('sk_test_');
  }

  private headers() {
    return {
      Authorization: `Bearer ${config.payments.paystack.secretKey}`,
      'Content-Type': 'application/json',
    };
  }

  async initiatePayment(req: InitiatePaymentRequest): Promise<InitiatePaymentResponse> {
    if (!this.isConfigured()) {
      return { success: false, provider: 'paystack', providerReference: '', message: 'Paystack not configured' };
    }

    const body: Record<string, unknown> = {
      email: req.email,
      amount: req.amountMinor,
      currency: req.currency,
      reference: req.idempotencyKey,
      callback_url: req.callbackUrl,
      metadata: { orderId: req.orderId, ...req.metadata },
    };

    if (req.subaccountCode) {
      body.subaccount = req.subaccountCode;
      if (req.platformFeeMinor !== undefined) {
        body.transaction_charge = req.platformFeeMinor;
      }
    }

    try {
      const res = await axios.post(`${PAYSTACK_BASE}/transaction/initialize`, body, {
        headers: this.headers(),
        timeout: 15000,
      });
      const data = res.data?.data;
      if (!res.data?.status || !data) {
        return { success: false, provider: 'paystack', providerReference: '', message: res.data?.message || 'Init failed', raw: res.data };
      }
      return {
        success: true,
        provider: 'paystack',
        providerReference: data.reference,
        authorizationUrl: data.authorization_url,
        accessCode: data.access_code,
        raw: data,
      };
    } catch (err: any) {
      logger.error('Paystack initiate error', { error: err.message, response: err.response?.data });
      return {
        success: false,
        provider: 'paystack',
        providerReference: '',
        message: err.response?.data?.message || err.message,
      };
    }
  }

  async verifyWebhook(
    headers: Record<string, string | string[] | undefined>,
    rawBody: string | Buffer
  ): Promise<WebhookVerificationResult> {
    const bodyStr = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
    if (!signatureValid(headers, bodyStr)) {
      return { valid: false, eventId: '', eventType: '', payload: {}, error: 'Invalid signature' };
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(bodyStr);
    } catch {
      return { valid: false, eventId: '', eventType: '', payload: {}, error: 'Invalid JSON' };
    }

    const event = String(payload.event ?? '');
    const data = (payload.data as any) ?? {};
    const kind = eventKind(event);
    // Refund messages have no id of their own, so each needs a key that tells refunds apart.
    const eventId = kind === 'paid' || event === 'charge.failed'
      ? `${data.id ?? referenceOf(data) ?? sha256(bodyStr)}:${event}`
      : `${event}:${data.refund_reference ?? data.id ?? sha256(bodyStr)}`;

    let status: PaymentStatus | undefined;
    if (event === 'charge.success') status = 'success';
    else if (event === 'charge.failed') status = 'failed';
    else if (event.startsWith('refund.')) status = 'refunded';

    return {
      valid: true,
      eventId,
      eventType: event,
      providerReference: referenceOf(data),
      status,
      kind,
      amountMinor: minorUnits(data.amount),
      refundMinor: kind === 'dispute_resolved' ? minorUnits(data.refund_amount) : minorUnits(data.amount),
      resolution: typeof data.resolution === 'string' ? data.resolution : undefined,
      currency: typeof data.currency === 'string' ? data.currency.toUpperCase() : undefined,
      payload,
    };
  }

  /** https://paystack.com/docs/payments/verify-payments/ */
  async verifyTransaction(reference: string): Promise<ProviderTransaction> {
    const res = await axios.get(`${PAYSTACK_BASE}/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: this.headers(), timeout: 15000,
    });
    const data = res.data?.data;
    if (!res.data?.status || !data) throw new Error('Payment provider could not confirm the transaction');
    return {
      status: String(data.status), reference: String(data.reference),
      amountMinor: minorUnits(data.amount), currency: String(data.currency ?? '').toUpperCase(),
    };
  }

  async refund(req: RefundRequest): Promise<RefundResponse> {
    if (!this.isConfigured()) {
      return { success: false, message: 'Paystack not configured' };
    }
    try {
      const res = await axios.post(
        `${PAYSTACK_BASE}/refund`,
        {
          transaction: req.providerReference,
          amount: req.amountMinor,
          currency: req.currency,
          merchant_note: req.reason,
        },
        { headers: this.headers(), timeout: 15000 }
      );
      return {
        success: Boolean(res.data?.status),
        refundReference: res.data?.data?.id?.toString(),
        status: res.data?.data?.status,
        message: res.data?.message,
      };
    } catch (err: any) {
      logger.error('Paystack refund error', { error: err.message });
      return { success: false, message: err.response?.data?.message || err.message };
    }
  }
}
