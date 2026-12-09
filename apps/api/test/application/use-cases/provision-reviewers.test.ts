import { Merchant, Store, merchantId, normalizeMerchantEmail, storeId, type StoreId } from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ScryptPasswordHasher } from '../../../src/adapters/crypto/scrypt-password-hasher.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { RepositoryStoreDirectory } from '../../../src/adapters/stores/repository-store-directory.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { ProvisionReviewers } from '../../../src/application/use-cases/merchant/provision-reviewers.js';

const KATIA = storeId('store-katia');
const OTHER_STORE = storeId('store-otra');
/** The configured reviewer of the real-money store (#291). */
const EMAIL = 'caja.katia@al-tiro.mx';
const PASSWORD = 'contrasena-de-la-caja';
const NEW_PASSWORD = 'otra-contrasena-de-la-caja';

const aStore = (id: StoreId, name = 'Tienda de Katia') =>
  Store.restore({
    id,
    name,
    branch: null,
    entryCode: id.replace('store-', ''),
    paymentMode: 'demo',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  });

describe('ProvisionReviewers', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let logger: MemoryLogger;
  let passwords: ScryptPasswordHasher;
  let provision: ProvisionReviewers;

  beforeEach(async () => {
    repos = inMemoryRepositories();
    clock = new FixedClock('2026-12-09T12:00:00.000Z');
    logger = new MemoryLogger();
    passwords = new ScryptPasswordHasher();
    provision = new ProvisionReviewers({
      merchants: repos.merchants,
      stores: new RepositoryStoreDirectory(repos.stores),
      passwords,
      ids: new SequentialIds('merchant'),
      clock,
      logger,
    });
    await repos.stores.save(aStore(KATIA));
  });

  /** Runs the use case for the configured pair, the way boot does. */
  const run = (options: { email?: string; password?: string; store?: StoreId } = {}) =>
    provision.execute({
      reviewers: [{ storeId: options.store ?? KATIA, email: options.email ?? EMAIL }],
      password: options.password ?? PASSWORD,
    });

  const reviewerOf = async (email = EMAIL) => repos.merchants.findByEmail(normalizeMerchantEmail(email));

  /** The stored hash of an account that must have one, without non-null assertions in the tests. */
  const passwordOf = (merchant: Merchant | null) => {
    if (!merchant?.password) throw new Error('the account has no stored password');
    return merchant.password;
  };

  it('creates a reviewer bound to the configured store', async () => {
    expect(await run()).toEqual({ created: 1, updated: 0, skipped: 0 });

    const merchant = await reviewerOf();
    expect(merchant).toMatchObject({ role: 'reviewer', storeId: KATIA, email: EMAIL });
    expect(merchant?.password).not.toBeNull();
    expect(await passwords.verify(PASSWORD, passwordOf(merchant))).toBe(true);
    // The counts are logged at info; the operator can see what boot did.
    expect(logger.entries).toContainEqual({
      level: 'info',
      message: 'operator reviewers provisioned',
      context: { created: 1, updated: 0, skipped: 0 },
    });
  });

  it('is a no-op on the next boot: same account, same password, nothing rewritten', async () => {
    await run();
    const first = await reviewerOf();

    expect(await run()).toEqual({ created: 0, updated: 0, skipped: 0 });

    const second = await reviewerOf();
    expect(second?.id).toBe(first?.id);
    expect(second?.createdAt).toEqual(first?.createdAt);
    expect(await repos.merchants.list()).toHaveLength(1);
  });

  it('re-hashes the password when the configured secret rotates, keeping the account', async () => {
    await run();
    const original = await reviewerOf();

    expect(await run({ password: NEW_PASSWORD })).toEqual({ created: 0, updated: 1, skipped: 0 });

    const rotated = await reviewerOf();
    expect(rotated?.id).toBe(original?.id);
    expect(rotated?.role).toBe('reviewer');
    expect(rotated?.storeId).toBe(KATIA);
    expect(await passwords.verify(NEW_PASSWORD, passwordOf(rotated))).toBe(true);
    expect(await passwords.verify(PASSWORD, passwordOf(rotated))).toBe(false);
  });

  it('skips a store that does not exist yet instead of crashing the boot', async () => {
    expect(await run({ store: storeId('store-missing') })).toEqual({
      created: 0,
      updated: 0,
      skipped: 1,
    });

    expect(await reviewerOf()).toBeNull();
    expect(logger.entries).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        context: expect.objectContaining({ storeId: 'store-missing', email: EMAIL }),
      }),
    );
  });

  it('never converts an existing account: an email owned by a seller is left untouched', async () => {
    const sellerPassword = await passwords.hash('la-contrasena-de-la-duena');
    const seller = Merchant.register({
      id: merchantId('merchant-duena'),
      name: 'Dueña de la tienda',
      email: EMAIL,
      password: sellerPassword,
      role: 'seller',
      now: clock.now(),
    });
    if (!seller.ok) throw new Error(seller.error);
    await repos.merchants.save(seller.value);

    expect(await run()).toEqual({ created: 0, updated: 0, skipped: 1 });

    const stored = await reviewerOf();
    expect(stored?.id).toBe(merchantId('merchant-duena'));
    expect(stored?.role).toBe('seller');
    expect(stored?.storeId).toBeNull();
    expect(await passwords.verify('la-contrasena-de-la-duena', passwordOf(stored))).toBe(true);
    expect(await passwords.verify(PASSWORD, passwordOf(stored))).toBe(false);
  });

  it('never moves an account: a reviewer of another store is skipped', async () => {
    await repos.stores.save(aStore(OTHER_STORE, 'Otra tienda'));
    await provision.execute({
      reviewers: [{ storeId: OTHER_STORE, email: EMAIL }],
      password: PASSWORD,
    });

    expect(await run()).toEqual({ created: 0, updated: 0, skipped: 1 });

    expect((await reviewerOf())?.storeId).toBe(OTHER_STORE);
  });

  it('never writes the password to a log line, at any level', async () => {
    await run();
    await run({ password: NEW_PASSWORD });

    const logs = JSON.stringify(logger.entries);
    expect(logs).not.toContain(PASSWORD);
    expect(logs).not.toContain(NEW_PASSWORD);
  });
});
