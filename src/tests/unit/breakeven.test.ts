const { breakEven } = require('../../../public/breakeven.js');

const base = { price: 10000, productCost: 3000, shipping: 1000, paymentFeeBps: 195, commissionBps: 1200, refundBps: 500 };

describe('break-even calculator', () => {
  it('computes contribution, CPA and ROAS', () => {
    const r = breakEven(base);
    expect(r.contribution).toBe(10000 - 3000 - 1000 - 195 - 1200 - 500);
    expect(r.breakEvenCpa).toBe(4105);
    expect(r.breakEvenRoas).toBeCloseTo(10000 / 4105, 6);
  });
  it('separates revenue from profit', () => {
    const r = breakEven({ ...base, adSpend: 50000, orders: 10 });
    expect(r.revenue).toBe(100000);
    expect(r.actualRoas).toBe(2);
    expect(r.net).toBe(41050 - 50000);
  });
  it('gives no ROAS target when each sale loses money', () => {
    expect(breakEven({ price: 100, productCost: 200 }).breakEvenRoas).toBeNull();
  });
  it('rejects fractions of a minor unit', () => {
    expect(() => breakEven({ price: 10.5 })).toThrow();
  });
});
