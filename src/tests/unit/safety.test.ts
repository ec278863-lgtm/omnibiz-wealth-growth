/** Test-mode guards: live keys are refused and demo routes need the explicit flag. */
function load<T>(env: Record<string, string>, path: string): T {
  const before = { ...process.env };
  Object.assign(process.env, env);
  let mod!: T;
  jest.isolateModules(() => { mod = require(path); });
  process.env = before;
  return mod;
}

describe('test-mode guards', () => {
  it('refuses a live Paystack key', () => {
    const live = load<any>({ PAYSTACK_SECRET_KEY: 'sk_live_fake' }, '../../adapters/payments');
    expect(() => live.getPaymentAdapter('paystack')).toThrow();
    const test = load<any>({ PAYSTACK_SECRET_KEY: 'sk_test_fake' }, '../../adapters/payments');
    expect(test.getPaymentAdapter('paystack').name).toBe('paystack');
  });
  it('has no demo routes without the flag', async () => {
    const request = require('supertest');
    const app = load<any>({ ALLOW_MOCK_PAYMENTS: 'false' }, '../../index').default;
    await request(app).post('/api/v1/demo/login').send({ as: 'seller' }).expect(404);
  });
});
