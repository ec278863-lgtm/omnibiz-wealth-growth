import { PaymentAdapter } from './types';
import { MockPaymentAdapter } from './mockAdapter';
import { PaystackAdapter } from './paystackAdapter';
import { config } from '../../config';

const mock = new MockPaymentAdapter();
const paystack = new PaystackAdapter();

/**
 * Select adapter: prefer configured real provider, else mock.
 * Flutterwave and Stripe adapters follow the same pattern (stubs for Phase 1).
 */
export function getPaymentAdapter(preferred?: string): PaymentAdapter {
  if (preferred === 'paystack' && paystack.isConfigured()) return paystack;
  if (preferred === 'mock') return mock;
  if (paystack.isConfigured()) return paystack;
  return mock;
}

export function listAvailableAdapters(): { name: string; configured: boolean }[] {
  return [
    { name: 'mock', configured: true },
    { name: 'paystack', configured: paystack.isConfigured() },
    { name: 'flutterwave', configured: Boolean(config.payments.flutterwave.secretKey) },
    { name: 'stripe', configured: Boolean(config.payments.stripe.secretKey) },
  ];
}

export * from './types';
export { MockPaymentAdapter, PaystackAdapter };
