import { EntryCode, Store, storeId, type PaymentMode } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { AllowlistLivePayments } from '../../../src/adapters/payments/live-payments-policies.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { EnforceLivePaymentsPolicy } from '../../../src/application/use-cases/payments/enforce-live-payments-policy.js';

describe('EnforceLivePaymentsPolicy (#31)', () => {
  const seed = async (repos: ReturnType<typeof inMemoryRepositories>, id: string, mode: PaymentMode) => {
    const entryCode = EntryCode.parse(id.replace('store-', ''));
    if (!entryCode.ok) throw new Error('setup');
    const store = Store.register({
      id: storeId(id),
      name: id,
      branch: null,
      entryCode: entryCode.value,
      paymentMode: mode,
      now: new Date(0),
    });
    if (!store.ok) throw new Error('setup');
    await repos.stores.save(store.value);
  };

  it('moves live stores outside the allowlist to simulated payments, and only those', async () => {
    const repos = inMemoryRepositories();
    await seed(repos, 'store-katia', 'live');
    await seed(repos, 'store-ajena', 'live');
    await seed(repos, 'store-demo', 'demo');
    const logger = new MemoryLogger();
    const enforce = new EnforceLivePaymentsPolicy({
      stores: repos.stores,
      livePayments: new AllowlistLivePayments([storeId('store-katia')]),
      logger,
    });

    expect(await enforce.execute()).toBe(1);
    expect((await repos.stores.findById(storeId('store-katia')))?.paymentMode).toBe('live');
    expect((await repos.stores.findById(storeId('store-ajena')))?.paymentMode).toBe('demo');
    expect((await repos.stores.findById(storeId('store-demo')))?.paymentMode).toBe('demo');
    expect(logger.entries).toEqual([
      expect.objectContaining({ level: 'warn', context: { storeId: 'store-ajena' } }),
    ]);
    // Idempotent: a second boot changes nothing.
    expect(await enforce.execute()).toBe(0);
  });
});
