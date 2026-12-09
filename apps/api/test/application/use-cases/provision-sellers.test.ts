import { Merchant, Store, merchantId, normalizeMerchantEmail, storeId, type StoreId } from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ScryptPasswordHasher } from '../../../src/adapters/crypto/scrypt-password-hasher.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { ProvisionSellers } from '../../../src/application/use-cases/merchant/provision-sellers.js';

const KATIA = storeId('store-katia');
const OTHER_STORE = storeId('store-otra');
const OTHER_MERCHANT = merchantId('merchant-otra-duena');
/** The operator seller configured for the team's real-money store (#332). */
const EMAIL = 'katia@al-tiro.mx';
const PASSWORD = 'contrasena-de-la-duena';
const NEW_PASSWORD = 'otra-contrasena-de-la-duena';

const aStore = (id: StoreId, merchantIdValue: string | null = null, name = 'Tienda de Katia') =>
  Store.restore({
    id,
    name,
    branch: null,
    entryCode: id.replace('store-', ''),
    paymentMode: 'demo',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    merchantId: merchantIdValue === null ? null : merchantId(merchantIdValue),
  });

describe('ProvisionSellers', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let logger: MemoryLogger;
  let passwords: ScryptPasswordHasher;
  let provision: ProvisionSellers;

  beforeEach(async () => {
    repos = inMemoryRepositories();
    clock = new FixedClock('2026-12-09T12:00:00.000Z');
    logger = new MemoryLogger();
    passwords = new ScryptPasswordHasher();
    provision = new ProvisionSellers({
      merchants: repos.merchants,
      stores: repos.stores,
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
      sellers: [{ storeId: options.store ?? KATIA, email: options.email ?? EMAIL }],
      password: options.password ?? PASSWORD,
    });

  const sellerOf = async (email = EMAIL) => repos.merchants.findByEmail(normalizeMerchantEmail(email));

  /** The stored hash of an account that must have one, without non-null assertions in the tests. */
  const passwordOf = (merchant: Merchant | null) => {
    if (!merchant?.password) throw new Error('the account has no stored password');
    return merchant.password;
  };

  it('creates a seller that owns the configured store', async () => {
    expect(await run()).toEqual({ created: 1, updated: 0, skipped: 0 });

    const merchant = await sellerOf();
    expect(merchant).toMatchObject({ role: 'seller', email: EMAIL });
    // A seller is not scoped to one store like a reviewer: it owns stores through the store.
    expect(merchant?.storeId).toBeNull();
    expect(await passwords.verify(PASSWORD, passwordOf(merchant))).toBe(true);

    const store = await repos.stores.findById(KATIA);
    expect(store?.merchantId).toBe(merchant?.id);
    // The store keeps everything else the fixture seeded (name, entry code, payment mode).
    expect(store).toMatchObject({ name: 'Tienda de Katia', entryCode: 'katia', paymentMode: 'demo' });

    // Counts only: no email, and obviously never the password.
    expect(logger.entries).toContainEqual({
      level: 'info',
      message: 'operator sellers provisioned',
      context: { created: 1, updated: 0, skipped: 0 },
    });
  });

  it('is a no-op on the next boot: same account, same owner, same password', async () => {
    await run();
    const first = await sellerOf();
    const firstStore = await repos.stores.findById(KATIA);

    expect(await run()).toEqual({ created: 0, updated: 0, skipped: 0 });

    const second = await sellerOf();
    expect(second?.id).toBe(first?.id);
    expect(second?.createdAt).toEqual(first?.createdAt);
    expect((await repos.stores.findById(KATIA))?.toSnapshot()).toEqual(firstStore?.toSnapshot());
    expect(await repos.merchants.list()).toHaveLength(1);
  });

  it('re-hashes the password when the configured secret rotates, keeping the account and store', async () => {
    await run();
    const original = await sellerOf();

    expect(await run({ password: NEW_PASSWORD })).toEqual({ created: 0, updated: 1, skipped: 0 });

    const rotated = await sellerOf();
    expect(rotated?.id).toBe(original?.id);
    expect(rotated?.role).toBe('seller');
    expect(await passwords.verify(NEW_PASSWORD, passwordOf(rotated))).toBe(true);
    expect(await passwords.verify(PASSWORD, passwordOf(rotated))).toBe(false);
    expect((await repos.stores.findById(KATIA))?.merchantId).toBe(rotated?.id);
  });

  it('binds an existing seller to the store it does not own yet, counting it as updated', async () => {
    // An account created earlier (for example through the real sign-up) that owns no store.
    const account = Merchant.register({
      id: merchantId('merchant-duena'),
      name: 'Katia',
      email: EMAIL,
      password: await passwords.hash(PASSWORD),
      role: 'seller',
      now: clock.now(),
    });
    if (!account.ok) throw new Error(account.error);
    await repos.merchants.save(account.value);

    expect(await run()).toEqual({ created: 0, updated: 1, skipped: 0 });

    expect((await repos.stores.findById(KATIA))?.merchantId).toBe(merchantId('merchant-duena'));
    // The password already matched: only the binding changed.
    expect(await passwords.verify(PASSWORD, passwordOf(account.value))).toBe(true);
  });

  it('skips a store that does not exist yet instead of crashing the boot', async () => {
    expect(await run({ store: storeId('store-missing') })).toEqual({
      created: 0,
      updated: 0,
      skipped: 1,
    });

    expect(await sellerOf()).toBeNull();
    expect(logger.entries).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: 'operator seller skipped: unknown store',
        context: expect.objectContaining({ storeId: 'store-missing', email: EMAIL }),
      }),
    );
  });

  it('never converts an account of another role: a reviewer email is skipped untouched', async () => {
    const reviewer = Merchant.register({
      id: merchantId('merchant-revisor'),
      name: 'Revisor de la caja',
      email: EMAIL,
      password: await passwords.hash(PASSWORD),
      role: 'reviewer',
      storeId: KATIA,
      now: clock.now(),
    });
    if (!reviewer.ok) throw new Error(reviewer.error);
    await repos.merchants.save(reviewer.value);

    expect(await run()).toEqual({ created: 0, updated: 0, skipped: 1 });

    const stored = await sellerOf();
    expect(stored?.id).toBe(merchantId('merchant-revisor'));
    expect(stored?.role).toBe('reviewer');
    expect((await repos.stores.findById(KATIA))?.merchantId).toBeNull();
    expect(logger.entries).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: 'operator seller skipped: email belongs to another account',
      }),
    );
  });

  it('never steals a store: one owned by another merchant is skipped and left untouched', async () => {
    await repos.stores.save(aStore(KATIA, 'merchant-otra-duena'));

    expect(await run()).toEqual({ created: 0, updated: 0, skipped: 1 });

    // No account was created for the configured email, and the store keeps its owner.
    expect(await sellerOf()).toBeNull();
    expect((await repos.stores.findById(KATIA))?.merchantId).toBe(OTHER_MERCHANT);
    expect(logger.entries).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: 'operator seller skipped: store belongs to another merchant',
      }),
    );
  });

  it('binds a seller that already owns other stores too; a merchant may own several', async () => {
    await repos.stores.save(aStore(OTHER_STORE, null, 'Otra tienda'));
    await run();
    const seller = await sellerOf();

    expect(
      await provision.execute({
        sellers: [
          { storeId: OTHER_STORE, email: EMAIL },
          { storeId: KATIA, email: EMAIL },
        ],
        password: PASSWORD,
      }),
    ).toEqual({ created: 0, updated: 1, skipped: 0 });
    expect((await repos.stores.findById(OTHER_STORE))?.merchantId).toBe(seller?.id);
    expect((await repos.stores.findById(KATIA))?.merchantId).toBe(seller?.id);
  });

  it('never writes the password to a log line, at any level', async () => {
    await run();
    await run({ password: NEW_PASSWORD });

    const logs = JSON.stringify(logger.entries);
    expect(logs).not.toContain(PASSWORD);
    expect(logs).not.toContain(NEW_PASSWORD);
  });
});
