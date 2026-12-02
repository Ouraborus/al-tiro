import { storeId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { StaticStaffCredentials } from '../../../src/adapters/auth/static-staff-credentials.js';

const DEMO = storeId('store-demo');
const OTHER = storeId('store-other');

const credentials = new StaticStaffCredentials({
  pins: [
    { storeId: DEMO, pin: '4821' },
    { storeId: OTHER, pin: '90210' },
  ],
  tokens: [
    { storeId: DEMO, token: 'token-demo' },
    { storeId: OTHER, token: 'token-other' },
  ],
});

describe('StaticStaffCredentials', () => {
  it('resolves the store that owns the PIN', async () => {
    expect(await credentials.storeIdForPin('4821')).toBe(DEMO);
    expect(await credentials.storeIdForPin('90210')).toBe(OTHER);
  });

  it('rejects an unknown or partial PIN', async () => {
    expect(await credentials.storeIdForPin('0000')).toBeNull();
    expect(await credentials.storeIdForPin('')).toBeNull();
    expect(await credentials.storeIdForPin('482')).toBeNull();
  });

  it('returns the token of the store and nothing for an unknown store', async () => {
    expect(await credentials.tokenFor(DEMO)).toBe('token-demo');
    expect(await credentials.tokenFor(storeId('store-unknown'))).toBeNull();
  });
});
