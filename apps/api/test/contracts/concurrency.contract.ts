import {
  GOOGLE_IDENTITY_PROVIDER,
  Merchant,
  MerchantIdentity,
  MerchantSession,
  Receipt,
  merchantId,
  receiptId,
} from '@al-tiro/domain';
import { DEMO_STORE, aPaidCheckout, aUnitProduct } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  EmailInUseError,
  IdentityInUseError,
  type Repositories,
} from '../../src/application/ports/repositories/index.js';
import { present, settle, together } from '../support/concurrency.js';

const digest = (character: string) => character.repeat(64);

const aMerchant = (id: string, email: string) => {
  const merchant = Merchant.register({
    id: merchantId(id),
    name: `Comercio ${id}`,
    email,
    password: { hash: 'a'.repeat(128), salt: 'b'.repeat(32) },
    now: new Date('2026-12-01T10:00:00.000Z'),
  });
  if (!merchant.ok) throw new Error(`fixture: ${merchant.error}`);
  return merchant.value;
};

const anIdentity = (subject: string, merchant: string) => {
  const identity = MerchantIdentity.link({
    provider: GOOGLE_IDENTITY_PROVIDER,
    subject,
    merchantId: merchantId(merchant),
    email: `${merchant}@example.com`,
    now: new Date('2026-12-01T10:00:00.000Z'),
  });
  if (!identity.ok) throw new Error(`fixture: ${identity.error}`);
  return identity.value;
};

/**
 * Concurrency contract for the shared repositories (#186). Both persistence adapters must behave
 * the same when two writers hit the same constraint at once; the money-path races themselves live
 * in the settlement/payment suites (#174, #183).
 */
export function describeConcurrencyContract(name: string, setup: () => Repositories): void {
  describe(`Repositories concurrency contract: ${name}`, () => {
    let repos: Repositories;

    beforeEach(() => {
      repos = setup();
    });

    it('lets exactly one of two simultaneous products with the same barcode win', async () => {
      const results = await together(
        () => repos.catalog.save(aUnitProduct()),
        () => repos.catalog.save(aUnitProduct({ id: 'p-leche-two' })),
      );

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.find((result) => !result.ok)).toEqual({ ok: false, error: 'duplicate-barcode' });
      // One row, not two: the unique index is the source of truth, not the pre-check.
      expect(await repos.catalog.listByStore(DEMO_STORE)).toHaveLength(1);
    });

    it('creates exactly one of two simultaneous accounts with the same email', async () => {
      const results = await together(
        () => settle(repos.merchants.save(aMerchant('merchant-a', 'katia@example.com'))),
        () => settle(repos.merchants.save(aMerchant('merchant-b', 'katia@example.com'))),
      );

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      const rejected = present(
        results.find((result) => !result.ok),
        'rejected account',
      );
      if (rejected.ok) throw new Error('unreachable');
      expect(rejected.reason).toBeInstanceOf(EmailInUseError);
      expect(await repos.merchants.findByEmail('katia@example.com')).not.toBeNull();
    });

    it('links exactly one of two simultaneous merchants to the same provider subject', async () => {
      const results = await together(
        () => settle(repos.merchantIdentities.save(anIdentity('google-subject-1', 'merchant-a'))),
        () => settle(repos.merchantIdentities.save(anIdentity('google-subject-1', 'merchant-b'))),
      );

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      const rejected = present(
        results.find((result) => !result.ok),
        'rejected identity',
      );
      if (rejected.ok) throw new Error('unreachable');
      expect(rejected.reason).toBeInstanceOf(IdentityInUseError);
      expect(
        await repos.merchantIdentities.find(GOOGLE_IDENTITY_PROVIDER, 'google-subject-1'),
      ).not.toBeNull();
    });

    it('gives one maintenance lease to exactly one of two owners', async () => {
      const now = new Date('2026-12-03T07:00:00.000Z');
      const results = await together(
        () => repos.jobLeases.acquire('nightly', 'api-a', now, 60_000),
        () => repos.jobLeases.acquire('nightly', 'api-b', now, 60_000),
      );

      expect(results.sort()).toEqual([false, true]);
    });

    it('counts both of two simultaneous authentication failures', async () => {
      const now = new Date('2026-12-03T07:00:00.000Z');
      const limit = { limit: 2, windowMs: 60_000 };

      await together(
        () => repos.authAttempts.registerFailure('sha256:identity', limit, now),
        () => repos.authAttempts.registerFailure('sha256:identity', limit, now),
      );

      expect(await repos.authAttempts.check('sha256:identity', limit, now)).toMatchObject({
        allowed: false,
      });
      // The window still ends on time: the concurrent writes did not extend it.
      expect(
        await repos.authAttempts.check(
          'sha256:identity',
          limit,
          new Date(now.getTime() + limit.windowMs + 1),
        ),
      ).toEqual({ allowed: true });
    });

    it('serialises two simultaneous saves of one receipt without duplicating it', async () => {
      const issued = Receipt.issue({
        id: receiptId('r-race'),
        checkout: aPaidCheckout(),
        now: new Date('2026-12-01T12:02:00.000Z'),
      });
      if (!issued.ok) throw new Error(`fixture: ${issued.error}`);
      const receipt = issued.value.receipt;
      const scanned = receipt.verify({ storeId: DEMO_STORE, now: new Date(), scanId: 'scan-race' }).receipt;

      const results = await together(
        () => settle(repos.receipts.save(receipt)),
        () => settle(repos.receipts.save(scanned)),
      );

      expect(results.every((result) => result.ok)).toBe(true);
      expect(await repos.receipts.findById(receipt.id)).not.toBeNull();
      expect(await repos.receipts.findByCheckoutId(receipt.checkoutId)).not.toBeNull();
    });

    it('cleans up expired rows while a live row is written, and keeps the live one', async () => {
      const now = new Date('2026-12-03T07:00:00.000Z');
      const expired = MerchantSession.restore({
        tokenHash: digest('a'),
        merchantId: merchantId('merchant-a'),
        createdAt: new Date(now.getTime() - 2 * 3_600_000),
        expiresAt: new Date(now.getTime() - 1_000),
      });
      const live = MerchantSession.restore({
        tokenHash: digest('b'),
        merchantId: merchantId('merchant-a'),
        createdAt: now,
        expiresAt: new Date(now.getTime() + 3_600_000),
      });
      await repos.merchantSessions.save(expired);

      const [, deleted] = await together(
        () => repos.merchantSessions.save(live),
        () => repos.merchantSessions.deleteExpired(now),
      );

      expect(deleted).toBe(1);
      expect(await repos.merchantSessions.findByTokenHash(digest('a'))).toBeNull();
      expect(await repos.merchantSessions.findByTokenHash(digest('b'))).not.toBeNull();
    });
  });
}
