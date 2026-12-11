import {
  Merchant,
  Store,
  merchantId,
  paymentAccount,
  storeId,
  type AccountRole,
  type MerchantSnapshot,
} from '@al-tiro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { AccountStaffAuthenticator } from '../../../src/adapters/auth/account-staff-authenticator.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { MerchantAuthenticator } from '../../../src/application/ports/merchant-authenticator.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const SELLER = merchantId('merchant-seller');
const OTHER_SELLER = merchantId('merchant-other');
const REVIEWER = merchantId('merchant-reviewer');

/** The credential every case sends; a map decides which account (if any) it resolves to. */
const TOKEN = 'session-token';

const sellerAccount = (overrides: Partial<MerchantSnapshot> = {}): Merchant =>
  Merchant.restore({
    id: SELLER,
    name: 'Vendedora',
    email: 'vendedora@example.com',
    password: null,
    role: 'seller',
    createdAt: NOW,
    ...overrides,
  });

const accountWithRole = (id: ReturnType<typeof merchantId>, role: AccountRole): Merchant =>
  Merchant.restore({
    id,
    name: 'Cuenta',
    email: `${role}@example.com`,
    password: null,
    role,
    ...(role === 'reviewer' ? { employerId: SELLER } : {}),
    createdAt: NOW,
  });

const store = (id: string, merchant: ReturnType<typeof merchantId>, createdAt: Date): Store =>
  Store.restore({
    id: storeId(id),
    name: `Abarrotes ${id}`,
    branch: null,
    entryCode: id,
    paymentMode: 'demo',
    createdAt,
    merchantId: merchant,
  });

describe('AccountStaffAuthenticator', () => {
  let repositories: ReturnType<typeof inMemoryRepositories>;

  beforeEach(() => {
    repositories = inMemoryRepositories();
  });

  const authenticatorFor = (account: Merchant | null): AccountStaffAuthenticator => {
    const accounts: MerchantAuthenticator = {
      authenticate: async (credential) => (credential === TOKEN ? account : null),
    };
    return new AccountStaffAuthenticator(accounts, repositories.reviewerAssignments, repositories.stores);
  };

  it('leaves archived stores out for sellers and reviewers (#385)', async () => {
    const archived = store('store-closed', SELLER, NOW).archiveBy(SELLER, null, NOW);
    if (!archived.ok) throw new Error('fixture');
    await repositories.stores.save(archived.value);
    await repositories.stores.save(store('store-open', SELLER, new Date('2026-12-02T12:00:00.000Z')));
    await repositories.reviewerAssignments.replace(
      REVIEWER,
      [storeId('store-closed'), storeId('store-open')],
      SELLER,
      NOW,
    );

    expect(await authenticatorFor(sellerAccount()).authenticate(TOKEN)).toEqual({
      accountId: SELLER,
      storeIds: [storeId('store-open')],
    });
    expect(await authenticatorFor(accountWithRole(REVIEWER, 'reviewer')).authenticate(TOKEN)).toEqual({
      accountId: REVIEWER,
      storeIds: [storeId('store-open')],
    });
  });

  it('resolves a seller to every store it owns, oldest first', async () => {
    await repositories.stores.save(store('store-b', SELLER, new Date('2026-12-02T12:00:00.000Z')));
    await repositories.stores.save(store('store-a', SELLER, new Date('2026-12-01T12:00:00.000Z')));
    // Another seller's store and the unowned demo fixture never enter the list.
    await repositories.stores.save(
      store('store-foreign', OTHER_SELLER, new Date('2026-11-30T12:00:00.000Z')),
    );

    const identity = await authenticatorFor(sellerAccount()).authenticate(TOKEN);

    expect(identity).toEqual({ accountId: SELLER, storeIds: [storeId('store-a'), storeId('store-b')] });
  });

  it('resolves a seller with no stores to an empty list, not to null', async () => {
    expect(await authenticatorFor(sellerAccount()).authenticate(TOKEN)).toEqual({
      accountId: SELLER,
      storeIds: [],
    });
  });

  it('keeps a suspended store in the seller’s list', async () => {
    const connected = paymentAccount({
      provider: 'pey',
      apiKeyId: null,
      secretRef: 'store/store-suspended/pey',
      connectedAt: NOW,
    });
    if (!connected.ok) throw new Error('fixture');
    const suspended = Store.restore({
      ...store('store-suspended', SELLER, NOW).toSnapshot(),
      paymentAccount: connected.value,
    }).suspend('merchant', NOW);
    await repositories.stores.save(suspended);

    expect(await authenticatorFor(sellerAccount()).authenticate(TOKEN)).toEqual({
      accountId: SELLER,
      storeIds: [storeId('store-suspended')],
    });
  });

  it('still resolves a reviewer to its assigned stores', async () => {
    await repositories.reviewerAssignments.replace(
      REVIEWER,
      [storeId('store-a'), storeId('store-b')],
      SELLER,
      NOW,
    );

    expect(await authenticatorFor(accountWithRole(REVIEWER, 'reviewer')).authenticate(TOKEN)).toEqual({
      accountId: REVIEWER,
      storeIds: [storeId('store-a'), storeId('store-b')],
    });
  });

  it('does not resolve a buyer or an admin', async () => {
    for (const role of ['buyer', 'admin'] as const) {
      expect(
        await authenticatorFor(accountWithRole(merchantId(`merchant-${role}`), role)).authenticate(TOKEN),
      ).toBeNull();
    }
  });

  it('does not resolve a disabled reviewer', async () => {
    const disabled = Merchant.restore({
      id: REVIEWER,
      name: 'Revisor',
      email: 'revisor@example.com',
      password: null,
      role: 'reviewer',
      employerId: SELLER,
      disabledAt: NOW,
      createdAt: NOW,
    });
    // The assignments are still stored: disabled is enough to refuse the credential.
    await repositories.reviewerAssignments.replace(REVIEWER, [storeId('store-a')], SELLER, NOW);

    expect(await authenticatorFor(disabled).authenticate(TOKEN)).toBeNull();
  });

  it('does not resolve an empty or unknown credential', async () => {
    const auth = authenticatorFor(sellerAccount());
    expect(await auth.authenticate('')).toBeNull();
    expect(await auth.authenticate('unknown-token')).toBeNull();
  });
});
