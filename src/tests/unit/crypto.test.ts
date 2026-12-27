import { sha256, hmacSha256, timingSafeEqual, randomToken } from '../../utils/crypto';

describe('Crypto utils', () => {
  test('sha256 deterministic', () => {
    expect(sha256('hello')).toBe(sha256('hello'));
    expect(sha256('hello')).not.toBe(sha256('world'));
    expect(sha256('hello')).toHaveLength(64);
  });

  test('hmacSha256', () => {
    const h = hmacSha256('secret', 'payload');
    expect(h).toHaveLength(64);
    expect(hmacSha256('secret', 'payload')).toBe(h);
    expect(hmacSha256('other', 'payload')).not.toBe(h);
  });

  test('timingSafeEqual', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'ab')).toBe(false);
  });

  test('randomToken length', () => {
    expect(randomToken(16)).toHaveLength(32); // hex
  });
});
