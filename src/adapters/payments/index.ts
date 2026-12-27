import { PaymentAdapter } from './types';
import { MockPaymentAdapter } from './mockAdapter';
import { PaystackAdapter } from './paystackAdapter';

const mock = new MockPaymentAdapter();
const paystack = new PaystackAdapter();

/**
 * Select adapter. Never falls back to the mock unless it is explicitly enabled.
 * Flutterwave and Stripe are not implemented.
 */
export function getPaymentAdapter(preferred?: string): PaymentAdapter {
  const available = [paystack, mock].filter((a) => a.isConfigured());
  const chosen = preferred ? available.find((a) => a.name === preferred) : available[0];
  if (!chosen) throw Object.assign(new Error('Payment provider not available'), { status: 400 });
  return chosen;
}

export function listAvailableAdapters(): { name: string; configured: boolean }[] {
  return [mock, paystack].map((a) => ({ name: a.name, configured: a.isConfigured() }));
}

export * from './types';
export { MockPaymentAdapter, PaystackAdapter };
