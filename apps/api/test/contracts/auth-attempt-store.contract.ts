import { beforeEach, describe, expect, it } from 'vitest';
import type { AuthAttemptLimit, AuthAttemptStore } from '../../src/application/ports/auth-attempt-store.js';

const MINUTE = 60_000;
const WINDOW = 15 * MINUTE;
const LIMIT: AuthAttemptLimit = { limit: 3, windowMs: WINDOW };
const START = new Date('2026-12-01T12:00:00.000Z');
const atMinutes = (minutes: number): Date => new Date(START.getTime() + minutes * MINUTE);
const at = (ms: number): Date => new Date(START.getTime() + ms);

/**
 * `AuthAttemptStore` contract (AGENTS.md §2.4): every adapter must persist the same fixed-window
 * semantics, so swapping the in-memory adapter for SQLite is a composition-root change.
 */
export function describeAuthAttemptStoreContract(name: string, setup: () => AuthAttemptStore): void {
  describe(`AuthAttemptStore contract: ${name}`, () => {
    let attempts: AuthAttemptStore;

    beforeEach(() => {
      attempts = setup();
    });

    it('allows a key that has no recorded failures', async () => {
      expect(await attempts.check('alpha', LIMIT, START)).toEqual({ allowed: true });
    });

    it('blocks once the failures reach the limit and reports the time left in the fixed window', async () => {
      for (let failure = 1; failure <= LIMIT.limit; failure += 1) {
        expect(await attempts.check('alpha', LIMIT, atMinutes(failure - 1))).toEqual({ allowed: true });
        await attempts.registerFailure('alpha', LIMIT, atMinutes(failure - 1));
      }

      // The first failure opened the window; later failures did not extend it.
      expect(await attempts.check('alpha', LIMIT, atMinutes(5))).toEqual({
        allowed: false,
        retryAfterSeconds: 600,
      });
      expect(await attempts.check('alpha', LIMIT, atMinutes(14.5))).toEqual({
        allowed: false,
        retryAfterSeconds: 30,
      });
      // Exactly at the boundary the window is over: a check must be allowed.
      expect(await attempts.check('alpha', LIMIT, atMinutes(15))).toEqual({ allowed: true });
    });

    it('rounds a partial second up and never answers with zero', async () => {
      for (let failure = 0; failure < LIMIT.limit; failure += 1) {
        await attempts.registerFailure('alpha', LIMIT, START);
      }

      expect(await attempts.check('alpha', LIMIT, new Date(at(WINDOW).getTime() - 1))).toEqual({
        allowed: false,
        retryAfterSeconds: 1,
      });
    });

    it('starts a fresh window after the previous one ended', async () => {
      for (let failure = 0; failure < LIMIT.limit; failure += 1) {
        await attempts.registerFailure('alpha', LIMIT, START);
      }

      // The first failure after the old window restarts the count and the deadline.
      await attempts.registerFailure('alpha', LIMIT, atMinutes(20));
      expect(await attempts.check('alpha', LIMIT, atMinutes(20))).toEqual({ allowed: true });
      await attempts.registerFailure('alpha', LIMIT, atMinutes(20));
      await attempts.registerFailure('alpha', LIMIT, atMinutes(20));
      expect(await attempts.check('alpha', LIMIT, atMinutes(20))).toEqual({
        allowed: false,
        retryAfterSeconds: 900,
      });
      // The new deadline is 20 + 15 minutes, independent of the first window.
      expect(await attempts.check('alpha', LIMIT, atMinutes(30))).toEqual({
        allowed: false,
        retryAfterSeconds: 300,
      });
    });

    it('clears one key without touching the others', async () => {
      for (let failure = 0; failure < LIMIT.limit; failure += 1) {
        await attempts.registerFailure('alpha', LIMIT, START);
        await attempts.registerFailure('beta', LIMIT, START);
      }
      expect(await attempts.check('alpha', LIMIT, START)).toMatchObject({ allowed: false });
      expect(await attempts.check('beta', LIMIT, START)).toMatchObject({ allowed: false });

      await attempts.clear('alpha');
      expect(await attempts.check('alpha', LIMIT, START)).toEqual({ allowed: true });
      expect(await attempts.check('beta', LIMIT, START)).toMatchObject({ allowed: false });
      // Clearing an unknown key is a no-op.
      await expect(attempts.clear('nobody')).resolves.toBeUndefined();
    });

    it('deletes only the windows that ended, and reports how many', async () => {
      const shortLimit: AuthAttemptLimit = { limit: 3, windowMs: 5 * MINUTE };
      await attempts.registerFailure('short', shortLimit, START);
      await attempts.registerFailure('long', LIMIT, START);

      expect(await attempts.deleteExpired(atMinutes(6))).toBe(1);
      // The long window kept its counter: two more failures, not three, reach its limit.
      await attempts.registerFailure('long', LIMIT, atMinutes(6));
      await attempts.registerFailure('long', LIMIT, atMinutes(6));
      expect(await attempts.check('long', LIMIT, atMinutes(6))).toEqual({
        allowed: false,
        retryAfterSeconds: 540,
      });
      // A deleted key starts from zero.
      expect(await attempts.check('short', shortLimit, atMinutes(6))).toEqual({ allowed: true });
      expect(await attempts.deleteExpired(atMinutes(100))).toBe(1);
      expect(await attempts.deleteExpired(atMinutes(100))).toBe(0);
    });

    it('applies the limit of each key independently', async () => {
      const strict: AuthAttemptLimit = { limit: 1, windowMs: WINDOW };
      await attempts.registerFailure('strict', strict, START);

      expect(await attempts.check('strict', strict, START)).toEqual({
        allowed: false,
        retryAfterSeconds: 900,
      });
      expect(await attempts.check('lenient', { limit: 5, windowMs: WINDOW }, START)).toEqual({
        allowed: true,
      });
    });
  });
}
