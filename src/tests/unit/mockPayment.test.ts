import { MockPaymentAdapter } from '../../adapters/payments/mockAdapter';

describe('MockPaymentAdapter', () => {
  const adapter = new MockPaymentAdapter();

  test('isConfigured', () => {
    expect(adapter.isConfigured()).toBe(true);
  });

  test('initiatePayment', async () => {
    const res = await adapter.initiatePayment({
      orderId: 'ord-1',
      amountMinor: 5000,
      currency: 'USD',
      email: 'buyer@example.com',
      callbackUrl: 'https://example.com/callback',
      idempotencyKey: 'idem-1',
    });
    expect(res.success).toBe(true);
    expect(res.provider).toBe('mock');
    expect(res.providerReference).toMatch(/^mock_/);
    expect(res.authorizationUrl).toBeTruthy();
  });

  test('verifyWebhook success', async () => {
    const body = JSON.stringify({
      event: 'charge.success',
      event_id: 'evt_1',
      data: { reference: 'mock_abc', amount_minor: 5000, currency: 'USD' },
    });
    const result = await adapter.verifyWebhook({}, body);
    expect(result.valid).toBe(true);
    expect(result.status).toBe('success');
    expect(result.providerReference).toBe('mock_abc');
  });

  test('verifyWebhook failed event', async () => {
    const body = JSON.stringify({
      event: 'charge.failed',
      data: { reference: 'mock_fail', status: 'failed' },
    });
    const result = await adapter.verifyWebhook({}, body);
    expect(result.valid).toBe(true);
    expect(result.status).toBe('failed');
  });

  test('refund', async () => {
    const res = await adapter.refund({
      providerReference: 'mock_abc',
      amountMinor: 5000,
      currency: 'USD',
      idempotencyKey: 'ref-1',
    });
    expect(res.success).toBe(true);
    expect(res.refundReference).toBeTruthy();
  });
});
