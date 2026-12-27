import { PaymentEventKind } from './types';

export function eventKind(event: string): PaymentEventKind {
  if (event === 'charge.success') return 'paid';
  if (['refund.pending', 'refund.processing', 'refund.needs-attention'].includes(event)) return 'refund_pending';
  if (event === 'refund.processed') return 'refunded';
  if (event === 'refund.failed') return 'refund_failed';
  if (event === 'charge.dispute.create' || event === 'charge.dispute.remind') return 'dispute_opened';
  if (event === 'charge.dispute.resolve') return 'dispute_resolved';
  return 'other';
}

/** Whole minor units only. Providers send some amounts as text. */
export function minorUnits(value: unknown): number | undefined {
  const n = typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

export function referenceOf(data: any): string | undefined {
  const r = data?.reference ?? data?.transaction_reference ?? data?.transaction?.reference ?? data?.provider_reference;
  return typeof r === 'string' && r.length > 0 && r.length <= 200 ? r : undefined;
}
