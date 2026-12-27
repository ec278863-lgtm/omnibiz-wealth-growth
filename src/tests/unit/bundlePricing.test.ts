import { allocate, tierUnitPrice } from '../../services/bundles/pricing';

describe('bundle pricing', () => {
  it('splits a price so the parts add up exactly', () => {
    const parts = allocate(1000, [333, 333, 334]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
  });
  it('applies the best tier reached', () => {
    const tiers = [{ minQuantity: 2, discountBps: 500 }, { minQuantity: 5, discountBps: 2000 }];
    expect([1, 2, 5].map((q) => tierUnitPrice(1000, q, tiers))).toEqual([1000, 950, 800]);
  });
});
