import {
  EntryCode,
  Merchant,
  MerchantSession,
  Store,
  merchantId,
  storeId,
  type MerchantId,
  type MerchantPassword,
  type StoreId,
} from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import type { PasswordHasher } from '../../../src/application/ports/password-hasher.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { AssignReviewerStores } from '../../../src/application/use-cases/merchant/staff/assign-reviewer-stores.js';
import { CreateReviewer } from '../../../src/application/use-cases/merchant/staff/create-reviewer.js';
import { ListStaff } from '../../../src/application/use-cases/merchant/staff/list-staff.js';
import { RemoveReviewer } from '../../../src/application/use-cases/merchant/staff/remove-reviewer.js';

const SELLER = merchantId('merchant-seller');
const OTHER_SELLER = merchantId('merchant-other');
const NOW = new Date('2026-12-01T12:00:00.000Z');
const PASSWORD = 'contrasena-segura';

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`fixture: ${result.error}`);
  return result.value;
};

/** Records what it hashed so the test can prove the plaintext never reaches storage. */
class RecordingHasher implements PasswordHasher {
  readonly hashed: string[] = [];

  async hash(password: string): Promise<MerchantPassword> {
    this.hashed.push(password);
    return { hash: `hash(${password})`, salt: 'salt' };
  }

  async verify(): Promise<boolean> {
    return true;
  }
}

const aStore = (repos: Repositories, id: string, owner: MerchantId, name = `Tienda ${id}`): Promise<Store> =>
  repos.stores
    .save(
      unwrap(
        Store.register({
          id: storeId(id),
          name,
          branch: null,
          entryCode: unwrap(EntryCode.parse(`code-${id}`)),
          paymentMode: 'demo',
          merchantId: owner,
          now: NOW,
        }),
      ),
    )
    .then(() =>
      repos.stores.findById(storeId(id)).then((store) => {
        if (store === null) throw new Error(`fixture: ${id} not stored`);
        return store;
      }),
    );

describe('seller-managed reviewers (#336)', () => {
  let repos: Repositories;
  let logger: MemoryLogger;
  let hasher: RecordingHasher;
  let clock: FixedClock;
  /** One generator for the whole test: a fresh one would reuse `id-1` and overwrite accounts. */
  let ids: SequentialIds;

  /** The seller's two stores and another seller's store, all in the database. */
  const STORE_A = storeId('store-a');
  const STORE_B = storeId('store-b');
  const STORE_OTHER = storeId('store-other');

  beforeEach(async () => {
    repos = inMemoryRepositories();
    logger = new MemoryLogger();
    hasher = new RecordingHasher();
    clock = new FixedClock(NOW.toISOString());
    ids = new SequentialIds('id');
    await aStore(repos, 'store-a', SELLER);
    await aStore(repos, 'store-b', SELLER);
    await aStore(repos, 'store-other', OTHER_SELLER);
  });

  const createReviewer = () =>
    new CreateReviewer({
      merchants: repos.merchants,
      reviewerAssignments: repos.reviewerAssignments,
      stores: repos.stores,
      passwords: hasher,
      ids,
      clock,
      logger,
    });

  const listStaff = () =>
    new ListStaff({
      merchants: repos.merchants,
      reviewerAssignments: repos.reviewerAssignments,
      stores: repos.stores,
      auditChecks: repos.auditChecks,
      clock,
    });

  const assignStores = () =>
    new AssignReviewerStores({
      merchants: repos.merchants,
      reviewerAssignments: repos.reviewerAssignments,
      stores: repos.stores,
      auditChecks: repos.auditChecks,
      clock,
      logger,
    });

  const removeReviewer = () =>
    new RemoveReviewer({
      merchants: repos.merchants,
      reviewerAssignments: repos.reviewerAssignments,
      merchantSessions: repos.merchantSessions,
      clock,
      logger,
    });

  describe('CreateReviewer', () => {
    it('creates a reviewer owned by the seller, hashes the password and assigns its stores', async () => {
      const reviewer = unwrap(
        await createReviewer().execute({
          sellerId: SELLER,
          name: '  Revisor   de caja ',
          email: 'Revisor@Example.com',
          temporaryPassword: PASSWORD,
          storeIds: [STORE_A, STORE_B],
        }),
      );

      expect(reviewer).toMatchObject({
        name: 'Revisor de caja',
        email: 'revisor@example.com',
        checksInWindow: 0,
        stores: [
          { id: 'store-a', name: 'Tienda store-a' },
          { id: 'store-b', name: 'Tienda store-b' },
        ],
      });

      const stored = await repos.merchants.findById(reviewer.id);
      expect(stored?.role).toBe('reviewer');
      expect(stored?.employerId).toBe(SELLER);
      // The account carries no store: the assignment table does.
      expect(stored?.storeId).toBeNull();
      expect(stored?.password).toEqual({ hash: `hash(${PASSWORD})`, salt: 'salt' });
      expect(hasher.hashed).toEqual([PASSWORD]);
      expect((await repos.reviewerAssignments.storesOf(reviewer.id)).map(String).sort()).toEqual([
        'store-a',
        'store-b',
      ]);
      // Ids only: never the email and, obviously, never the password.
      const creation = logger.entries.find((entry) => entry.message === 'reviewer created');
      expect(creation?.context).toEqual({ reviewerId: reviewer.id, sellerId: SELLER });
      expect(JSON.stringify(logger.entries)).not.toContain(PASSWORD);
      expect(JSON.stringify(logger.entries)).not.toContain('revisor@example.com');
    });

    it('allows creating a reviewer with no store: it simply cannot verify anything yet', async () => {
      const reviewer = unwrap(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Revisor nuevo',
          email: 'nuevo@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [],
        }),
      );
      expect(reviewer.stores).toEqual([]);
      expect(await repos.reviewerAssignments.storesOf(reviewer.id)).toEqual([]);
    });

    it('answers email-in-use and creates nothing', async () => {
      const seller = unwrap(
        Merchant.register({
          id: merchantId('merchant-existing'),
          name: 'Otra cuenta',
          email: 'revisor@example.com',
          password: { hash: 'h', salt: 's' },
          now: NOW,
        }),
      );
      await repos.merchants.save(seller);

      expect(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Revisor',
          email: 'REVISOR@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [STORE_A],
        }),
      ).toEqual({ ok: false, error: 'email-in-use' });
      expect((await repos.merchants.list()).length).toBe(1);
      expect(hasher.hashed).toEqual([]);
    });

    it('refuses a store the seller does not own and creates nothing', async () => {
      expect(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Revisor',
          email: 'revisor@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [STORE_A, STORE_OTHER],
        }),
      ).toEqual({ ok: false, error: 'store-not-found' });
      expect(await repos.merchants.findByEmail('revisor@example.com')).toBeNull();
      expect(hasher.hashed).toEqual([]);
    });

    it('refuses a weak password without hashing it', async () => {
      expect(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Revisor',
          email: 'revisor@example.com',
          temporaryPassword: 'corta',
          storeIds: [],
        }),
      ).toEqual({ ok: false, error: 'invalid-password' });
      expect(hasher.hashed).toEqual([]);
    });
  });

  describe('ListStaff', () => {
    it('lists the seller’s active reviewers with their own stores and the checks in the window', async () => {
      const first = unwrap(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Primero',
          email: 'primero@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [STORE_A, STORE_B],
        }),
      );
      const second = unwrap(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Segundo',
          email: 'segundo@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [],
        }),
      );
      // A removed reviewer is no longer listed.
      await removeReviewer().execute({ sellerId: SELLER, reviewerId: second.id });

      await repos.auditChecks.upsert({
        id: 'check-1',
        storeId: STORE_A,
        receiptId: 'r-1',
        outcome: 'matched',
        totalCentavos: 100,
        checkedAt: new Date('2026-12-01T11:00:00.000Z'),
        reviewerAccountId: first.id,
      });
      await repos.auditChecks.upsert({
        id: 'check-old',
        storeId: STORE_A,
        receiptId: 'r-old',
        outcome: 'matched',
        totalCentavos: 100,
        checkedAt: new Date('2026-11-01T11:00:00.000Z'),
        reviewerAccountId: first.id,
      });

      const listed = await listStaff().execute({ sellerId: SELLER });
      expect(listed.map((reviewer) => reviewer.id)).toEqual([first.id]);
      expect(listed[0]).toMatchObject({
        name: 'Primero',
        email: 'primero@example.com',
        checksInWindow: 1,
      });
      expect(listed[0]?.stores.map((store) => store.id)).toEqual(['store-a', 'store-b']);
      expect(listed[0]?.createdAt).toEqual(NOW);
    });

    it('never lists another seller’s reviewers', async () => {
      unwrap(
        await createReviewer().execute({
          sellerId: OTHER_SELLER,
          name: 'Revisor ajeno',
          email: 'ajeno@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [STORE_OTHER],
        }),
      );
      expect(await listStaff().execute({ sellerId: SELLER })).toEqual([]);
    });

    it('filters the assigned stores to the ones the seller still owns', async () => {
      const reviewer = unwrap(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Revisor',
          email: 'revisor@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [STORE_A],
        }),
      );
      // A store that used to be the seller's, already reassigned to somebody else.
      await repos.reviewerAssignments.replace(reviewer.id, [STORE_A, STORE_OTHER], SELLER, NOW);
      const listed = await listStaff().execute({ sellerId: SELLER });
      expect(listed[0]?.stores.map((store) => store.id)).toEqual(['store-a']);
    });
  });

  describe('AssignReviewerStores', () => {
    it('replaces only the seller’s assignments and leaves the other stores untouched', async () => {
      const reviewer = unwrap(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Revisor',
          email: 'revisor@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [STORE_A],
        }),
      );
      // An assignment to a store the seller does not own (perhaps transferred away already).
      await repos.reviewerAssignments.replace(reviewer.id, [STORE_A, STORE_OTHER], SELLER, NOW);

      unwrap(
        await assignStores().execute({
          sellerId: SELLER,
          reviewerId: reviewer.id,
          storeIds: [STORE_B],
        }),
      );

      expect((await repos.reviewerAssignments.storesOf(reviewer.id)).map(String).sort()).toEqual([
        'store-b',
        'store-other',
      ]);
      expect(logger.entries.map((entry) => entry.message)).toContain('reviewer stores assigned');
    });

    it('refuses a store the seller does not own', async () => {
      const reviewer = unwrap(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Revisor',
          email: 'revisor@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [],
        }),
      );
      expect(
        await assignStores().execute({
          sellerId: SELLER,
          reviewerId: reviewer.id,
          storeIds: [STORE_OTHER],
        }),
      ).toEqual({ ok: false, error: 'store-not-found' });
    });

    it('answers not-found for another seller’s reviewer', async () => {
      const reviewer = unwrap(
        await createReviewer().execute({
          sellerId: OTHER_SELLER,
          name: 'Revisor ajeno',
          email: 'ajeno@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [],
        }),
      );
      expect(
        await assignStores().execute({
          sellerId: SELLER,
          reviewerId: reviewer.id,
          storeIds: [STORE_A],
        }),
      ).toEqual({ ok: false, error: 'not-found' });
    });
  });

  describe('RemoveReviewer', () => {
    it('disables the account, clears its assignments and ends its sessions', async () => {
      const reviewer = unwrap(
        await createReviewer().execute({
          sellerId: SELLER,
          name: 'Revisor',
          email: 'revisor@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [STORE_A],
        }),
      );
      const tokenHash = 'a'.repeat(64);
      await repos.merchantSessions.save(
        unwrap(MerchantSession.issue({ merchantId: reviewer.id, tokenHash, now: NOW })),
      );

      unwrap(await removeReviewer().execute({ sellerId: SELLER, reviewerId: reviewer.id }));

      const stored = await repos.merchants.findById(reviewer.id);
      expect(stored?.isDisabled).toBe(true);
      expect(stored?.disabledAt).toEqual(NOW);
      expect(await repos.reviewerAssignments.storesOf(reviewer.id)).toEqual([]);
      expect(await repos.merchantSessions.findByTokenHash(tokenHash)).toBeNull();
      expect(logger.entries.map((entry) => entry.message)).toContain('reviewer removed');
    });

    it('answers not-found for another seller’s reviewer and changes nothing', async () => {
      const reviewer = unwrap(
        await createReviewer().execute({
          sellerId: OTHER_SELLER,
          name: 'Revisor ajeno',
          email: 'ajeno@example.com',
          temporaryPassword: PASSWORD,
          storeIds: [STORE_OTHER],
        }),
      );
      expect(await removeReviewer().execute({ sellerId: SELLER, reviewerId: reviewer.id })).toEqual({
        ok: false,
        error: 'not-found',
      });
      expect((await repos.merchants.findById(reviewer.id))?.isDisabled).toBe(false);
      expect(await repos.reviewerAssignments.storesOf(reviewer.id)).toHaveLength(1);
    });
  });

  it('exposes the reviewer store ids as StoreId values', async () => {
    const reviewer = unwrap(
      await createReviewer().execute({
        sellerId: SELLER,
        name: 'Revisor',
        email: 'revisor@example.com',
        temporaryPassword: PASSWORD,
        storeIds: [STORE_A],
      }),
    );
    expect((await repos.reviewerAssignments.storesOf(reviewer.id))[0] satisfies StoreId | undefined).toBe(
      STORE_A,
    );
  });
});
