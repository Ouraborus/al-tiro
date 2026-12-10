import {
  EntryCode,
  Store,
  paymentAccount,
  paymentAccountSecretRefs,
  storeId,
  type PaymentMode,
} from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { AllowlistLivePayments } from '../../../src/adapters/payments/live-payments-policies.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import type { SecretStore } from '../../../src/application/ports/secret-store.js';
import { SIMULATED_CODI_STATUS } from '../../../src/application/use-cases/merchant/hackathon-demo-mode.js';
import { EnforceLivePaymentsPolicy } from '../../../src/application/use-cases/payments/enforce-live-payments-policy.js';

// HACKATHON(#31): remove after Hackatón México 2026
describe('EnforceLivePaymentsPolicy (#31)', () => {
  const secretRef = (id: string) => `store/${id}/pey`;

  const seed = async (
    repos: ReturnType<typeof inMemoryRepositories>,
    id: string,
    mode: PaymentMode,
    options: { withAccount?: 'real' | 'simulated' } = {},
  ) => {
    const entryCode = EntryCode.parse(id.replace('store-', ''));
    if (!entryCode.ok) throw new Error('setup');
    const registered = Store.register({
      id: storeId(id),
      name: id,
      branch: null,
      entryCode: entryCode.value,
      paymentMode: mode,
      now: new Date(0),
    });
    if (!registered.ok) throw new Error('setup');
    let store = registered.value;
    if (options.withAccount) {
      const real = options.withAccount === 'real';
      const account = paymentAccount({
        provider: 'pey',
        apiKeyId: real ? '01JKEY' : null,
        bankAccountId: real ? '01JBANK' : null,
        secretRef: secretRef(id),
        codiStatus: real ? 'PENDING' : SIMULATED_CODI_STATUS,
        connectedAt: new Date(0),
      });
      if (!account.ok) throw new Error('setup');
      store = store.connectPaymentAccount(account.value);
    }
    await repos.stores.save(store);
  };

  const storeSecrets = async (secrets: SecretStore, id: string) => {
    const refs = paymentAccountSecretRefs({ secretRef: secretRef(id) });
    await secrets.put(refs.apiKey, 'pey_live_third_party');
    await secrets.put(refs.webhookSecret, 'whsec_current');
    await secrets.put(refs.previousWebhookSecret, 'whsec_previous');
    return refs;
  };

  const setup = () => {
    const repos = inMemoryRepositories();
    const secrets = new InMemorySecretStore();
    const logger = new MemoryLogger();
    const enforce = new EnforceLivePaymentsPolicy({
      stores: repos.stores,
      secrets,
      livePayments: new AllowlistLivePayments([storeId('store-ejemplo')]),
      logger,
    });
    return { repos, secrets, logger, enforce };
  };

  it('moves live stores outside the allowlist to simulated payments, and only those', async () => {
    const { repos, logger, enforce } = setup();
    await seed(repos, 'store-ejemplo', 'live');
    await seed(repos, 'store-ajena', 'live');
    await seed(repos, 'store-demo', 'demo');

    expect(await enforce.execute()).toEqual({ demoted: 1, purged: 0 });
    expect((await repos.stores.findById(storeId('store-ejemplo')))?.paymentMode).toBe('live');
    expect((await repos.stores.findById(storeId('store-ajena')))?.paymentMode).toBe('demo');
    expect((await repos.stores.findById(storeId('store-demo')))?.paymentMode).toBe('demo');
    expect(logger.entries).toEqual([
      expect.objectContaining({ level: 'warn', context: { storeId: 'store-ajena' } }),
    ]);
    // Idempotent: a second pass changes nothing.
    expect(await enforce.execute()).toEqual({ demoted: 0, purged: 0 });
  });

  it('drops the legacy credentials and pey ids of a store outside the allowlist', async () => {
    const { repos, secrets, logger, enforce } = setup();
    await seed(repos, 'store-ajena', 'live', { withAccount: 'real' });
    const refs = await storeSecrets(secrets, 'store-ajena');

    expect(await enforce.execute()).toEqual({ demoted: 1, purged: 1 });

    const store = await repos.stores.findById(storeId('store-ajena'));
    expect(store?.paymentMode).toBe('demo');
    expect(store?.paymentAccount).toMatchObject({
      apiKeyId: null,
      bankAccountId: null,
      codiStatus: SIMULATED_CODI_STATUS,
      secretRef: secretRef('store-ajena'),
    });
    for (const ref of [refs.apiKey, refs.webhookSecret, refs.previousWebhookSecret]) {
      expect(await secrets.get(ref)).toEqual({ ok: false, error: 'not-found' });
    }
    // Ids and refs are logged, never a secret value.
    expect(JSON.stringify(logger.entries)).not.toContain('pey_live_third_party');
    expect(JSON.stringify(logger.entries)).not.toContain('whsec_');
    // Idempotent: nothing left to drop.
    expect(await enforce.execute()).toEqual({ demoted: 0, purged: 0 });
  });

  it('purges a demo store that still holds a stored key without any pey id', async () => {
    const { repos, secrets, enforce } = setup();
    await seed(repos, 'store-ajena', 'demo', { withAccount: 'simulated' });
    const refs = await storeSecrets(secrets, 'store-ajena');

    expect(await enforce.execute()).toEqual({ demoted: 0, purged: 1 });
    expect(await secrets.get(refs.apiKey)).toEqual({ ok: false, error: 'not-found' });
  });

  it('never touches the allowlisted store or an already simulated one', async () => {
    const { repos, secrets, enforce } = setup();
    await seed(repos, 'store-ejemplo', 'live', { withAccount: 'real' });
    await seed(repos, 'store-clean', 'demo', { withAccount: 'simulated' });
    const refs = await storeSecrets(secrets, 'store-ejemplo');

    expect(await enforce.execute()).toEqual({ demoted: 0, purged: 0 });
    expect(await secrets.get(refs.apiKey)).toMatchObject({ ok: true, value: 'pey_live_third_party' });
    expect((await repos.stores.findById(storeId('store-ejemplo')))?.paymentAccount?.apiKeyId).toBe('01JKEY');
  });

  it('keeps the account when a secret cannot be deleted, so the next pass retries', async () => {
    const { repos, secrets, enforce } = setup();
    await seed(repos, 'store-ajena', 'live', { withAccount: 'real' });
    await storeSecrets(secrets, 'store-ajena');
    const failing: SecretStore = {
      durable: false,
      get: (ref) => secrets.get(ref),
      put: (ref, value) => secrets.put(ref, value),
      delete: async () => ({ ok: false, error: 'unavailable' }),
    };
    const blocked = new EnforceLivePaymentsPolicy({
      stores: repos.stores,
      secrets: failing,
      livePayments: new AllowlistLivePayments([storeId('store-ejemplo')]),
    });

    expect(await blocked.execute()).toEqual({ demoted: 1, purged: 0 });
    // Demoted already, but the pey ids stay until the credentials are really gone.
    const store = await repos.stores.findById(storeId('store-ajena'));
    expect(store?.paymentMode).toBe('demo');
    expect(store?.paymentAccount?.apiKeyId).toBe('01JKEY');

    expect(await enforce.execute()).toEqual({ demoted: 0, purged: 1 });
    expect((await repos.stores.findById(storeId('store-ajena')))?.paymentAccount?.apiKeyId).toBeNull();
  });
});
