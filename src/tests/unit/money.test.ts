import {
  assertMinor,
  createMoney,
  add,
  subtract,
  multiplyBps,
  calculateCommission,
  validateMinPrice,
  formatMinor,
} from '../../utils/money';
import { CommissionConfig } from '../../types';

const config: CommissionConfig = {
  platformCommissionBps: 1200,
  minPriceByCurrency: { USD: 100, GHS: 500 },
  processingFeeBpsByProvider: { mock: 0 },
};

describe('Money utilities', () => {
  test('assertMinor rejects floats', () => {
    expect(() => assertMinor(10.5)).toThrow();
    expect(assertMinor(100)).toBe(100);
  });

  test('createMoney', () => {
    const m = createMoney(1500, 'USD');
    expect(m.amountMinor).toBe(1500);
    expect(m.currency).toBe('USD');
  });

  test('add and subtract same currency', () => {
    const a = createMoney(1000, 'USD');
    const b = createMoney(300, 'USD');
    expect(add(a, b).amountMinor).toBe(1300);
    expect(subtract(a, b).amountMinor).toBe(700);
  });

  test('add rejects currency mismatch', () => {
    expect(() => add(createMoney(100, 'USD'), createMoney(100, 'GHS'))).toThrow(/mismatch/);
  });

  test('multiplyBps 12%', () => {
    // 10000 minor * 1200 bps = 1200
    expect(multiplyBps(10000, 1200)).toBe(1200);
    // rounding
    expect(multiplyBps(1, 1200)).toBe(0); // 0.12 rounds to 0
    expect(multiplyBps(10, 1200)).toBe(1); // 1.2 -> 1
  });

  test('calculateCommission', () => {
    const { platformFeeMinor, sellerNetMinor } = calculateCommission(10000, 1200);
    expect(platformFeeMinor).toBe(1200);
    expect(sellerNetMinor).toBe(8800);
    expect(platformFeeMinor + sellerNetMinor).toBe(10000);
  });

  test('validateMinPrice', () => {
    expect(() => validateMinPrice(50, 'USD', config)).toThrow(/below minimum/);
    expect(() => validateMinPrice(100, 'USD', config)).not.toThrow();
    expect(() => validateMinPrice(0, 'USD', config)).toThrow();
  });

  test('formatMinor', () => {
    expect(formatMinor(1999, 'USD')).toBe('19.99 USD');
    expect(formatMinor(500, 'GHS')).toBe('5.00 GHS');
  });
});
