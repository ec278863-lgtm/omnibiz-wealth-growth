/**
 * Money utilities — integer minor-unit arithmetic only.
 * Never use floating-point for financial calculations.
 */

import { CurrencyCode, Money, CommissionConfig } from '../types';

export function assertMinor(amount: number, label = 'amount'): number {
  if (!Number.isInteger(amount)) {
    throw new Error(`${label} must be an integer minor unit, got ${amount}`);
  }
  if (!Number.isSafeInteger(amount)) {
    throw new Error(`${label} exceeds safe integer range`);
  }
  return amount;
}

export function createMoney(amountMinor: number, currency: CurrencyCode): Money {
  return { amountMinor: assertMinor(amountMinor), currency };
}

export function add(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
  return createMoney(a.amountMinor + b.amountMinor, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
  return createMoney(a.amountMinor - b.amountMinor, a.currency);
}

export function multiplyBps(amountMinor: number, bps: number): number {
  // bps = basis points (1/100 of a percent). 10000 bps = 100%
  assertMinor(amountMinor);
  if (!Number.isInteger(bps) || bps < 0) {
    throw new Error(`bps must be non-negative integer, got ${bps}`);
  }
  // Use integer math: (amount * bps) / 10000, rounded half-up
  const product = BigInt(amountMinor) * BigInt(bps);
  const divisor = 10000n;
  const half = divisor / 2n;
  const result = (product + half) / divisor;
  return Number(result);
}

export function calculateCommission(
  priceMinor: number,
  commissionBps: number
): { platformFeeMinor: number; sellerNetMinor: number } {
  const platformFeeMinor = multiplyBps(priceMinor, commissionBps);
  const sellerNetMinor = priceMinor - platformFeeMinor;
  if (sellerNetMinor < 0) {
    throw new Error('Commission exceeds price');
  }
  return { platformFeeMinor, sellerNetMinor };
}

export function validateMinPrice(
  priceMinor: number,
  currency: CurrencyCode,
  config: CommissionConfig
): void {
  assertMinor(priceMinor, 'price');
  if (priceMinor <= 0) {
    throw new Error('Price must be positive');
  }
  const min = config.minPriceByCurrency[currency];
  if (min !== undefined && priceMinor < min) {
    throw new Error(
      `Price ${priceMinor} ${currency} is below minimum ${min} minor units`
    );
  }
}

export function formatMinor(amountMinor: number, currency: CurrencyCode): string {
  // Display helper only — not for arithmetic
  const decimals: Record<string, number> = {
    USD: 2, GHS: 2, NGN: 2, KES: 2, ZAR: 2, EUR: 2, GBP: 2,
    JPY: 0, // example of zero-decimal
  };
  const d = decimals[currency] ?? 2;
  const factor = 10 ** d;
  const major = (amountMinor / factor).toFixed(d);
  return `${major} ${currency}`;
}

/** Zero-decimal currencies (amount is already major unit) */
export const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'KRW', 'VND', 'CLP']);

export function isZeroDecimal(currency: CurrencyCode): boolean {
  return ZERO_DECIMAL_CURRENCIES.has(currency);
}
