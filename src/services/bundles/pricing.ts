import { multiplyBps } from '../../utils/money';

/** Splits a bundle price over its paid items in proportion to list price. The parts add up exactly. */
export function allocate(totalMinor: number, listPrices: number[]): number[] {
  const sum = listPrices.reduce((a, b) => a + b, 0);
  const parts = listPrices.map((p) => Number((BigInt(totalMinor) * BigInt(p)) / BigInt(sum)));
  let left = totalMinor - parts.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % parts.length, left--) parts[i] += 1;
  return parts;
}

export interface Tier { minQuantity: number; discountBps: number }

/** Unit price after the best quantity tier the buyer qualifies for. */
export function tierUnitPrice(priceMinor: number, quantity: number, tiers: Tier[]): number {
  const best = Math.max(0, ...tiers.filter((t) => quantity >= t.minQuantity).map((t) => t.discountBps));
  return priceMinor - multiplyBps(priceMinor, best);
}
