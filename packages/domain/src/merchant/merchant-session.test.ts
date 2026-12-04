import { describe, expect, it } from 'vitest';
import { merchantId } from '../shared/ids.js';
import {
  MERCHANT_SESSION_TTL_SECONDS,
  MerchantSession,
  type MerchantSessionError,
} from './merchant-session.js';

const hash = 'a'.repeat(64);
const now = new Date('2026-12-01T12:00:00.000Z');

const issue = (
  overrides: Partial<{ tokenHash: string; now: Date; ttlSeconds: number }> = {},
): MerchantSession => {
  const result = MerchantSession.issue({
    merchantId: merchantId('merchant-1'),
    tokenHash: overrides.tokenHash ?? hash,
    now: overrides.now ?? now,
    ...(overrides.ttlSeconds === undefined ? {} : { ttlSeconds: overrides.ttlSeconds }),
  });
  if (!result.ok) throw new Error(`fixture: ${result.error}`);
  return result.value;
};

describe('MerchantSession', () => {
  it('issues a session that expires twelve hours after it was created', () => {
    const session = issue();
    expect(session.toSnapshot()).toEqual({
      tokenHash: hash,
      merchantId: 'merchant-1',
      version: 0,
      createdAt: now,
      expiresAt: new Date(now.getTime() + MERCHANT_SESSION_TTL_SECONDS * 1_000),
    });
  });

  it('accepts a shorter TTL for tests and honours the expiry boundary', () => {
    const session = issue({ ttlSeconds: 60 });
    expect(session.isExpired(new Date(now.getTime() + 59_999))).toBe(false);
    expect(session.isExpired(new Date(now.getTime() + 60_000))).toBe(true);
  });

  it('refuses a token hash that is not a SHA-256 digest', () => {
    for (const tokenHash of ['', 'a'.repeat(63), 'A'.repeat(64), 'not-hex', 'g'.repeat(64)]) {
      const result = MerchantSession.issue({
        merchantId: merchantId('merchant-1'),
        tokenHash,
        now,
      });
      expect(result).toEqual({ ok: false, error: 'invalid-token-hash' satisfies MerchantSessionError });
    }
  });

  it('restores a persisted session', () => {
    const session = issue();
    expect(MerchantSession.restore(session.toSnapshot()).toSnapshot()).toEqual(session.toSnapshot());
  });
});
