/**
 * Provider-independent payment adapter interfaces.
 * Real credentials must be configured; mock is used when keys are absent.
 */

import { CurrencyCode, PaymentStatus } from '../../types';

export interface InitiatePaymentRequest {
  orderId: string;
  amountMinor: number;
  currency: CurrencyCode;
  email: string;
  customerName?: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
  idempotencyKey: string;
  subaccountCode?: string;
  platformFeeMinor?: number;
}

export interface InitiatePaymentResponse {
  success: boolean;
  provider: string;
  providerReference: string;
  authorizationUrl?: string;
  accessCode?: string;
  message?: string;
  raw?: Record<string, unknown>;
}

export type PaymentEventKind =
  'paid' | 'refund_pending' | 'refunded' | 'refund_failed' | 'dispute_opened' | 'dispute_resolved' | 'other';

export interface ProviderTransaction { status: string; reference: string; amountMinor?: number; currency?: string }

export interface WebhookVerificationResult {
  kind?: PaymentEventKind;
  refundMinor?: number;
  resolution?: string;
  valid: boolean;
  eventId: string;
  eventType: string;
  providerReference?: string;
  status?: PaymentStatus;
  amountMinor?: number;
  currency?: string;
  payload: Record<string, unknown>;
  error?: string;
}

export interface RefundRequest {
  providerReference: string;
  amountMinor: number;
  currency: CurrencyCode;
  reason?: string;
  idempotencyKey: string;
}

export interface RefundResponse {
  success: boolean;
  refundReference?: string;
  status?: string;
  message?: string;
}

export interface PaymentAdapter {
  readonly name: 'paystack' | 'flutterwave' | 'stripe' | 'mock';
  isConfigured(): boolean;
  initiatePayment(req: InitiatePaymentRequest): Promise<InitiatePaymentResponse>;
  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: string | Buffer): Promise<WebhookVerificationResult>;
  refund(req: RefundRequest): Promise<RefundResponse>;
  /** Asks the provider directly. When present, no order is paid without it. */
  verifyTransaction?(reference: string): Promise<ProviderTransaction>;
  getTransactionStatus?(providerReference: string): Promise<{ status: PaymentStatus; raw?: unknown }>;
}
