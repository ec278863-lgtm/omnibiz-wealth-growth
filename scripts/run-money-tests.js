/**
 * Standalone money tests without Jest (for environments with slow npm).
 * Run: node scripts/run-money-tests.js
 */
const assert = require('assert');

// Inline minimal copies of money functions for pure verification
function assertMinor(amount, label = 'amount') {
  if (!Number.isInteger(amount)) throw new Error(`${label} must be integer`);
  if (!Number.isSafeInteger(amount)) throw new Error(`${label} exceeds safe integer`);
  return amount;
}

function multiplyBps(amountMinor, bps) {
  assertMinor(amountMinor);
  if (!Number.isInteger(bps) || bps < 0) throw new Error('bps invalid');
  const product = BigInt(amountMinor) * BigInt(bps);
  const divisor = 10000n;
  const half = divisor / 2n;
  return Number((product + half) / divisor);
}

function calculateCommission(priceMinor, commissionBps) {
  const platformFeeMinor = multiplyBps(priceMinor, commissionBps);
  const sellerNetMinor = priceMinor - platformFeeMinor;
  if (sellerNetMinor < 0) throw new Error('Commission exceeds price');
  return { platformFeeMinor, sellerNetMinor };
}

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log('PASS:', name);
    passed++;
  } catch (e) {
    console.log('FAIL:', name, '-', e.message);
    failed++;
  }
}

test('assertMinor rejects float', () => {
  assert.throws(() => assertMinor(10.5));
});

test('assertMinor accepts int', () => {
  assert.strictEqual(assertMinor(100), 100);
});

test('12% of 10000 = 1200', () => {
  assert.strictEqual(multiplyBps(10000, 1200), 1200);
});

test('commission splits correctly', () => {
  const { platformFeeMinor, sellerNetMinor } = calculateCommission(10000, 1200);
  assert.strictEqual(platformFeeMinor, 1200);
  assert.strictEqual(sellerNetMinor, 8800);
  assert.strictEqual(platformFeeMinor + sellerNetMinor, 10000);
});

test('commission on 1 unit rounds', () => {
  const { platformFeeMinor, sellerNetMinor } = calculateCommission(1, 1200);
  assert.strictEqual(platformFeeMinor + sellerNetMinor, 1);
});

test('15% of 20000', () => {
  assert.strictEqual(multiplyBps(20000, 1500), 3000);
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
