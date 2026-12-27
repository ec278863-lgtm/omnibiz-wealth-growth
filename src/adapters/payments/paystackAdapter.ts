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
} from './types';
import { config } from '../../config';
import { hmacSha256, timingSafeEqual } from '../../utils/crypto';
import { PaymentStatus } from '../../types';
import { logger } from '../../utils/logger';

const PAYSTACK_BASE = 'https://api.paystack.co';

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
    const secret = config.payments.paystack.webhookSecret || config.payments.paystack.secretKey;
    if (!secret) {
      return { valid: false, eventId: '', eventType: '', payload: {}, error: 'No webhook secret configured' };
    }

    const signature = (headers['x-paystack-signature'] as string) || '';
    const bodyStr = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
    const computed = hmacSha256(secret, bodyStr);

    if (!timingSafeEqual(signature, computed)) {
      return { valid: false, eventId: '', eventType: '', payload: {}, error: 'Invalid signature' };
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(bodyStr);
    } catch {
      return { valid: false, eventId: '', eventType: '', payload: {}, error: 'Invalid JSON' };
    }

    const event = payload.event as string;
    const data = (payload.data as Record<string, unknown>) || {};
    const eventId = (data.id?.toString() || (data.reference as string) || '') + ':' + event;

    let status: PaymentStatus | undefined;
    if (event === 'charge.success') status = 'success';
    else if (event === 'charge.failed') status = 'failed';
    else if (event?.includes('refund')) status = 'refunded';

    return {
      valid: true,
      eventId,
      eventType: event,
      providerReference: data.reference as string,
      status,
      amountMinor: data.amount as number | undefined,
      currency: (data.currency as string)?.toUpperCase(),
      payload,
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
