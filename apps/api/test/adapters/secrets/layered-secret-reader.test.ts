import { err } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { EnvSecretStore } from '../../../src/adapters/secrets/env-secret-store.js';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import { LayeredSecretReader } from '../../../src/adapters/secrets/layered-secret-reader.js';
import type { SecretReader } from '../../../src/application/ports/secret-store.js';

describe('LayeredSecretReader', () => {
  it('answers from the first layer that knows the ref', async () => {
    const env = new EnvSecretStore({ PEY_API_KEY: 'from-env' }, { 'store/katia/pey/api-key': 'PEY_API_KEY' });
    const stored = new InMemorySecretStore();
    await stored.put('store/katia/pey/api-key', 'from-store');
    await stored.put('store/a/pey/api-key', 'store-a');
    const reader = new LayeredSecretReader([env, stored]);

    expect(await reader.get('store/katia/pey/api-key')).toEqual({ ok: true, value: 'from-env' });
    expect(await reader.get('store/a/pey/api-key')).toEqual({ ok: true, value: 'store-a' });
    expect(await reader.get('store/b/pey/api-key')).toEqual({ ok: false, error: 'not-found' });
  });

  it('stops at a real failure instead of hiding it behind a later layer', async () => {
    const broken: SecretReader = { get: async () => err('corrupted') };
    const stored = new InMemorySecretStore();
    await stored.put('store/a/pey/api-key', 'store-a');
    expect(await new LayeredSecretReader([broken, stored]).get('store/a/pey/api-key')).toEqual({
      ok: false,
      error: 'corrupted',
    });
    expect(await new LayeredSecretReader([]).get('store/a/pey/api-key')).toEqual({
      ok: false,
      error: 'not-found',
    });
  });
});
