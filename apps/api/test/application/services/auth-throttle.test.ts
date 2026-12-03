import { createHash } from 'node:crypto';
import { FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAuthAttemptStore } from '../../../src/adapters/persistence/in-memory/in-memory-auth-attempt-store.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { openSqliteDatabase } from '../../../src/adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import { AUTH_THROTTLE_LIMITS, AuthThrottle } from '../../../src/application/services/auth-throttle.js';

const START = '2026-12-01T12:00:00.000Z';
const EMAIL = 'katia@example.com';
const IP = '203.0.113.10';
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

describe('AuthThrottle', () => {
  let clock: FixedClock;
  let attempts: InMemoryAuthAttemptStore;
  let logger: MemoryLogger;
  let throttle: AuthThrottle;

  beforeEach(() => {
    clock = new FixedClock(START);
    attempts = new InMemoryAuthAttemptStore();
    logger = new MemoryLogger();
    throttle = new AuthThrottle({ attempts, clock, logger });
  });

  /** One rejected merchant sign-in, as the HTTP route does it: check, then count the failure. */
  const rejectMerchantSignIn = async (email = EMAIL, ip = IP): Promise<void> => {
    expect(await throttle.checkMerchantSignIn(email, ip)).toEqual({ allowed: true });
    await throttle.registerMerchantSignInFailure(email, ip);
  };

  it('stores only a SHA-256 digest of the lowercased/trimmed email and store code', async () => {
    await throttle.registerMerchantSignInFailure('  KATIA@Example.COM ', IP);
    await throttle.registerStaffSignInFailure(' Demo ', IP);

    const keys = attempts.snapshot().map((row) => row.key);
    expect(keys).toContain(`merchant-sign-in:email:${sha256('katia@example.com')}`);
    expect(keys).toContain(`staff-sign-in:store:${sha256('demo')}`);
    const stored = JSON.stringify(keys);
    expect(stored).not.toContain('katia');
    expect(stored).not.toContain('KATIA');
    expect(stored).not.toContain('demo');
  });

  it('writes no plaintext identifier to the SQLite attempt table', async () => {
    const db = openSqliteDatabase(':memory:');
    const sqliteThrottle = new AuthThrottle({ attempts: sqliteRepositories(db).authAttempts, clock, logger });
    await sqliteThrottle.registerMerchantSignInFailure('  KATIA@Example.COM ', IP);
    await sqliteThrottle.registerStaffSignInFailure(' Demo ', IP);

    const rows = db.prepare('SELECT key, failures, expires_at FROM auth_throttle').all() as {
      key: string;
      failures: number;
      expires_at: string;
    }[];
    // Two buckets per rejected attempt: the identity and the client IP.
    expect(rows).toHaveLength(4);
    const keys = rows.map((row) => row.key);
    expect(keys).toContain(`merchant-sign-in:email:${sha256('katia@example.com')}`);
    expect(keys).toContain(`staff-sign-in:store:${sha256('demo')}`);
    const stored = JSON.stringify(rows);
    expect(stored).not.toContain('katia');
    expect(stored).not.toContain('KATIA');
    expect(stored).not.toContain('demo');
    db.close();
  });

  it('blocks the sixth merchant sign-in for one email and logs only kind and wait', async () => {
    for (let failure = 0; failure < AUTH_THROTTLE_LIMITS.merchantSignInEmail.limit; failure += 1) {
      await rejectMerchantSignIn();
    }

    expect(await throttle.checkMerchantSignIn(EMAIL, IP)).toEqual({
      allowed: false,
      retryAfterSeconds: 15 * 60,
    });
    expect(logger.entries).toEqual([
      {
        level: 'warn',
        message: 'auth rate limited',
        context: { kind: 'merchant-sign-in', retryAfterSeconds: 900 },
      },
    ]);
    expect(JSON.stringify(logger.entries)).not.toContain(EMAIL);
    expect(JSON.stringify(logger.entries)).not.toContain(IP);
  });

  it('clears the email bucket after a successful sign-in and keeps the IP count', async () => {
    for (let failure = 0; failure < AUTH_THROTTLE_LIMITS.merchantSignInEmail.limit; failure += 1) {
      await rejectMerchantSignIn();
    }
    expect(await throttle.checkMerchantSignIn(EMAIL, IP)).toMatchObject({ allowed: false });

    await throttle.clearMerchantSignIn(EMAIL);
    // The email identity is fresh again; the IP bucket still holds 5 failures (limit 20).
    expect(await throttle.checkMerchantSignIn(EMAIL, IP)).toEqual({ allowed: true });
  });

  it('keeps the email and IP buckets independent', async () => {
    for (let failure = 0; failure < AUTH_THROTTLE_LIMITS.merchantSignInEmail.limit; failure += 1) {
      await rejectMerchantSignIn();
    }
    expect(await throttle.checkMerchantSignIn(EMAIL, IP)).toMatchObject({ allowed: false });
    // A blocked identity does not lock every account for the same client.
    expect(await throttle.checkMerchantSignIn('otra@example.com', IP)).toEqual({ allowed: true });

    // Exhaust the IP bucket across identities (5 + 15 = 20 failures); no identity gets blocked.
    for (let failure = 0; failure < 15; failure += 1) {
      const email = `otra-${failure}@example.com`;
      expect(await throttle.checkMerchantSignIn(email, IP)).toEqual({ allowed: true });
      await throttle.registerMerchantSignInFailure(email, IP);
    }
    expect(await throttle.checkMerchantSignIn('tercera@example.com', IP)).toEqual({
      allowed: false,
      retryAfterSeconds: 15 * 60,
    });
  });

  it('blocks the eleventh staff sign-in for one store, then frees it on success', async () => {
    for (let failure = 0; failure < AUTH_THROTTLE_LIMITS.staffSignInStore.limit; failure += 1) {
      expect(await throttle.checkStaffSignIn('demo', IP)).toEqual({ allowed: true });
      await throttle.registerStaffSignInFailure('demo', IP);
    }
    expect(await throttle.checkStaffSignIn('demo', IP)).toEqual({
      allowed: false,
      retryAfterSeconds: 15 * 60,
    });
    // Another store from the same client is untouched (the IP bucket is at 10 of 20).
    expect(await throttle.checkStaffSignIn('katia', IP)).toEqual({ allowed: true });

    await throttle.clearStaffSignIn('demo');
    expect(await throttle.checkStaffSignIn('demo', IP)).toEqual({ allowed: true });
  });

  it('blocks the twenty-first Google sign-in from one IP and logs only the bucket kind', async () => {
    for (let attempt = 0; attempt < AUTH_THROTTLE_LIMITS.googleSignInIp.limit; attempt += 1) {
      expect(await throttle.checkGoogleSignIn(IP)).toEqual({ allowed: true });
      await throttle.registerGoogleSignInFailure(IP);
    }

    expect(await throttle.checkGoogleSignIn(IP)).toEqual({
      allowed: false,
      retryAfterSeconds: 15 * 60,
    });
    // Another client is unaffected: the bucket is per IP, not global.
    expect(await throttle.checkGoogleSignIn('198.51.100.7')).toEqual({ allowed: true });
    // The stored key is the hashed-free IP bucket of the dedicated kind; the log carries no IP.
    expect(attempts.snapshot().map((row) => row.key)).toContain(`merchant-google-sign-in:ip:${IP}`);
    expect(logger.entries.at(-1)).toEqual({
      level: 'warn',
      message: 'auth rate limited',
      context: { kind: 'merchant-google-sign-in', retryAfterSeconds: 900 },
    });
    expect(JSON.stringify(logger.entries)).not.toContain(IP);
  });

  it('shares the unknown-IP bucket for Google sign-in and frees it when the window expires', async () => {
    for (let attempt = 0; attempt < AUTH_THROTTLE_LIMITS.googleSignInIp.limit; attempt += 1) {
      expect(await throttle.checkGoogleSignIn(null)).toEqual({ allowed: true });
      await throttle.registerGoogleSignInFailure(null);
    }
    expect(await throttle.checkGoogleSignIn(null)).toMatchObject({ allowed: false });
    expect(await throttle.checkGoogleSignIn('0.0.0.0')).toMatchObject({ allowed: false });
    expect(attempts.snapshot().map((row) => row.key)).toContain('merchant-google-sign-in:ip:unknown');

    clock.advance(AUTH_THROTTLE_LIMITS.googleSignInIp.windowMs);
    expect(await throttle.checkGoogleSignIn(null)).toEqual({ allowed: true });
  });

  it('counts every accepted sign-up request per IP and blocks the sixth', async () => {
    for (let attempt = 0; attempt < AUTH_THROTTLE_LIMITS.merchantSignUpIp.limit; attempt += 1) {
      expect(await throttle.checkMerchantSignUp(IP)).toEqual({ allowed: true });
      await throttle.countMerchantSignUpAttempt(IP);
    }

    expect(await throttle.checkMerchantSignUp(IP)).toEqual({
      allowed: false,
      retryAfterSeconds: 60 * 60,
    });
    expect(await throttle.checkMerchantSignUp('198.51.100.7')).toEqual({ allowed: true });
  });

  it('shares one bucket for a missing or unusable client IP', async () => {
    for (let attempt = 0; attempt < AUTH_THROTTLE_LIMITS.merchantSignUpIp.limit; attempt += 1) {
      expect(await throttle.checkMerchantSignUp(null)).toEqual({ allowed: true });
      await throttle.countMerchantSignUpAttempt(null);
    }

    expect(await throttle.checkMerchantSignUp(null)).toMatchObject({ allowed: false });
    expect(await throttle.checkMerchantSignUp('0.0.0.0')).toMatchObject({ allowed: false });
    expect(await throttle.checkMerchantSignUp('198.51.100.7')).toEqual({ allowed: true });
    expect(attempts.snapshot().map((row) => row.key)).toContain('merchant-sign-up:ip:unknown');
  });

  it('allows the retry once the fixed window expired', async () => {
    for (let failure = 0; failure < AUTH_THROTTLE_LIMITS.merchantSignInEmail.limit; failure += 1) {
      await rejectMerchantSignIn();
    }
    expect(await throttle.checkMerchantSignIn(EMAIL, IP)).toMatchObject({ allowed: false });

    clock.advance(AUTH_THROTTLE_LIMITS.merchantSignInEmail.windowMs);
    expect(await throttle.checkMerchantSignIn(EMAIL, IP)).toEqual({ allowed: true });
  });
});
