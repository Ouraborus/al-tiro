import { EntryCode, Store, storeId, type PaymentMode } from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { FakePaymentGateway } from '../../../src/adapters/payments/fake-payment-gateway.js';
import type { LiveGatewayFactory } from '../../../src/adapters/payments/pey-gateway-factory.js';
import { StoreAwarePaymentGatewayResolver } from '../../../src/adapters/payments/store-aware-payment-gateway-resolver.js';
import {
  AllowAllLivePayments,
  AllowlistLivePayments,
} from '../../../src/adapters/payments/live-payments-policies.js';
import type { LivePaymentsPolicy } from '../../../src/application/ports/live-payments-policy.js';

const fake = (secret: string) =>
  new FakePaymentGateway({ clock: new FixedClock(), ids: new SequentialIds(), webhookSecret: secret });

describe('StoreAwarePaymentGatewayResolver', () => {
  const demo = fake('demo');
  const liveA = fake('live-a');

  const setup = async (
    live: LiveGatewayFactory | null,
    livePayments: LivePaymentsPolicy = new AllowAllLivePayments(),
  ) => {
    const repos = inMemoryRepositories();
    const save = async (id: string, code: string, mode: PaymentMode) => {
      const entryCode = EntryCode.parse(code);
      if (!entryCode.ok) throw new Error('setup');
      const store = Store.register({
        id: storeId(id),
        name: `Tienda ${code}`,
        branch: null,
        entryCode: entryCode.value,
        paymentMode: mode,
        now: new Date(0),
      });
      if (!store.ok) throw new Error('setup');
      await repos.stores.save(store.value);
    };
    await save('store-demo', 'demo', 'demo');
    await save('store-a', 'tienda-a', 'live');
    await save('store-b', 'tienda-b', 'live');
    return new StoreAwarePaymentGatewayResolver({ stores: repos.stores, live, demo, livePayments });
  };

  it('serves a live store outside the live-payments allowlist with the simulated provider (#31)', async () => {
    const factory: LiveGatewayFactory = { forStore: async () => liveA };
    const resolver = await setup(factory, new AllowlistLivePayments([storeId('store-a')]));
    expect(await resolver.forStore(storeId('store-a'))).toEqual({ ok: true, value: liveA });
    expect(await resolver.forStore(storeId('store-b'))).toEqual({ ok: true, value: demo });
  });

  it('serves demo stores with the simulated provider and live ones with their own gateway', async () => {
    const factory: LiveGatewayFactory = {
      forStore: async (store) => (store.id === 'store-a' ? liveA : null),
    };
    const resolver = await setup(factory);
    expect(await resolver.forStore(storeId('store-demo'))).toEqual({ ok: true, value: demo });
    expect(await resolver.forStore(storeId('store-a'))).toEqual({ ok: true, value: liveA });
  });

  it('serves a simulated checkout the simulated provider, even when its store has no live one (#397)', async () => {
    const fakeMode = await setup(null);
    expect(await fakeMode.forCheckout({ storeId: storeId('store-a'), simulated: true })).toEqual({
      ok: true,
      value: demo,
    });
    // A real checkout keeps today's answer: a live store without a usable account is not connected.
    expect(await fakeMode.forCheckout({ storeId: storeId('store-a'), simulated: false })).toEqual({
      ok: false,
      error: 'store-not-connected',
    });
  });

  it('serves a real checkout with the store gateway, never the simulated one (#397)', async () => {
    const factory: LiveGatewayFactory = { forStore: async () => liveA };
    const resolver = await setup(factory);
    expect(await resolver.forCheckout({ storeId: storeId('store-a'), simulated: false })).toEqual({
      ok: true,
      value: liveA,
    });
    expect(await resolver.forCheckout({ storeId: storeId('store-a'), simulated: true })).toEqual({
      ok: true,
      value: demo,
    });
  });
  it('never falls back to another account: a live store without its own is not connected', async () => {
    const resolver = await setup({ forStore: async () => null });
    expect(await resolver.forStore(storeId('store-b'))).toEqual({ ok: false, error: 'store-not-connected' });
    expect(await resolver.forStore(storeId('nobody'))).toEqual({ ok: false, error: 'store-not-connected' });
    const fakeMode = await setup(null);
    expect(await fakeMode.forStore(storeId('store-a'))).toEqual({ ok: false, error: 'store-not-connected' });
    expect(await fakeMode.forStore(storeId('store-demo'))).toEqual({ ok: true, value: demo });
  });
});
