import { randomUUID as uuidv4 } from 'crypto';
import {
  PaymentAdapter,
  InitiatePaymentRequest,
  InitiatePaymentResponse,
  WebhookVerificationResult,
  RefundRequest,
  RefundResponse,
} from './types';
import { PaymentStatus } from '../../types';
import { config } from '../../config';
import { sha256 } from '../../utils/crypto';
import { eventKind, minorUnits, referenceOf } from './events';

export class MockPaymentAdapter implements PaymentAdapter {
  readonly name = 'mock' as const;

  isConfigured(): boolean {
    return config.allowMockPayments;
  }

  async initiatePayment(req: InitiatePaymentRequest): Promise<InitiatePaymentResponse> {
    const ref = `mock_${uuidv4().replace(/-/g, '').slice(0, 16)}`;
    return {
      success: true,
      provider: 'mock',
      providerReference: ref,
      authorizationUrl: `https://mock-payments.local/pay/${ref}?order=${req.orderId}`,
      accessCode: ref,
      message: 'Mock payment initiated',
      raw: { mock: true, amountMinor: req.amountMinor, currency: req.currency },
    };
  }

  async verifyWebhook(
    headers: Record<string, string | string[] | undefined>,
    rawBody: string | Buffer
  ): Promise<WebhookVerificationResult> {
    const body = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(body);
    } catch {
      return { valid: false, eventId: '', eventType: '', payload: {}, error: 'Invalid JSON' };
    }

    const eventId = (payload.event_id as string) || `mock_evt_${sha256(body).slice(0, 16)}`;
    const eventType = (payload.event as string) || 'charge.success';
    const data = (payload.data as Record<string, unknown>) || payload;

    let status: PaymentStatus = 'success';
    if (eventType.includes('failed') || data.status === 'failed') status = 'failed';
    if (eventType.includes('refund')) status = 'refunded';

    return {
      valid: true,
      eventId,
      eventType,
      providerReference: referenceOf(data),
      status,
      kind: status === 'failed' && eventKind(eventType) === 'paid' ? 'other' : eventKind(eventType),
      refundMinor: minorUnits(data.refund_amount ?? data.amount_minor),
      resolution: typeof data.resolution === 'string' ? data.resolution : undefined,
      amountMinor: data.amount_minor as number | undefined,
      currency: data.currency as string | undefined,
      payload,
    };
  }

  async refund(req: RefundRequest): Promise<RefundResponse> {
    return {
      success: true,
      refundReference: `mock_ref_${uuidv4().slice(0, 8)}`,
      status: 'processed',
      message: 'Mock refund processed',
    };
  }

  async getTransactionStatus(providerReference: string): Promise<{ status: PaymentStatus; raw?: unknown }> {
    return { status: 'success', raw: { mock: true, reference: providerReference } };
  }
}
