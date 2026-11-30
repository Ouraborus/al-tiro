import { storeId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { StaticStaffAuthenticator } from './static-staff-authenticator.js';

describe('StaticStaffAuthenticator', () => {
  const auth = new StaticStaffAuthenticator([
    { token: 'token-for-store-a', storeId: storeId('store-a') },
    { token: 'token-for-store-b', storeId: storeId('store-b') },
  ]);

  it('resolves a token to its store', async () => {
    expect(await auth.authenticate('token-for-store-b')).toEqual({ storeId: 'store-b' });
  });

  it.each(['', 'token-for-store', 'TOKEN-FOR-STORE-A'])('rejects %j', async (credential) => {
    expect(await auth.authenticate(credential)).toBeNull();
  });
});
