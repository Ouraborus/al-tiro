import { storeId } from '@al-tiro/domain';
import { DEMO_STORE } from '../../../src/main/demo-store.js';
import { describe, expect, it } from 'vitest';
import type { StaffCredentials } from '../../../src/application/ports/staff-credentials.js';
import type { StoreDirectory } from '../../../src/application/ports/store-directory.js';
import { StaffSignIn } from '../../../src/application/use-cases/staff/staff-sign-in.js';

const OTHER_STORE_ID = storeId('store-other');

const stores: StoreDirectory = {
  findByEntryCode: async (code) => (code === DEMO_STORE.entryCode ? DEMO_STORE : null),
  findById: async (id) => (id === DEMO_STORE.id ? DEMO_STORE : null),
};

const credentials = (overrides: Partial<StaffCredentials> = {}): StaffCredentials => ({
  storeIdForPin: async (pin) => (pin === '4821' ? DEMO_STORE.id : null),
  tokenFor: async (id) => (id === DEMO_STORE.id ? 'staff-token-demo' : null),
  ...overrides,
});

const signIn = (deps: Partial<StaffCredentials> = {}) =>
  new StaffSignIn({ stores, credentials: credentials(deps) });

describe('StaffSignIn', () => {
  it('exchanges the store code and PIN for the store token', async () => {
    const result = await signIn().execute({ storeCode: DEMO_STORE.entryCode, pin: '4821' });

    expect(result).toEqual({
      ok: true,
      value: { token: 'staff-token-demo', store: { id: DEMO_STORE.id, name: DEMO_STORE.name } },
    });
  });

  it('answers the same for an unknown store, a wrong PIN and a PIN of another store', async () => {
    const cases = [
      await signIn({
        storeIdForPin: async () => OTHER_STORE_ID,
      }).execute({ storeCode: DEMO_STORE.entryCode, pin: '90210' }),
      await signIn().execute({ storeCode: DEMO_STORE.entryCode, pin: '0000' }),
      await signIn().execute({ storeCode: 'nowhere', pin: '4821' }),
      await signIn({ tokenFor: async () => null }).execute({ storeCode: DEMO_STORE.entryCode, pin: '4821' }),
    ];

    for (const result of cases) expect(result).toEqual({ ok: false, error: 'invalid-credentials' });
  });
});
