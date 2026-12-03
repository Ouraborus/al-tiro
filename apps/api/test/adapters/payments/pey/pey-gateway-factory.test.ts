import {
  EntryCode,
  Store,
  clearPreviousWebhookSecret,
  paymentAccount,
  rotatePaymentAccountSecrets,
  storeId,
  type StoreId,
} from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../../src/adapters/logging/json-logger.js';
import { PeyGatewayFactory } from '../../../../src/adapters/payments/pey-gateway-factory.js';
import { InMemorySecretStore } from '../../../../src/adapters/secrets/in-memory-secret-store.js';
import { validRequest } from '../../../contracts/payment-gateway.contract.js';
import { FakePeyServer } from '../../../support/fake-pey-server.js';

const clock = new FixedClock('2026-12-02T12:00:00.000Z');
const server = await FakePeyServer.start(() => clock.now());
afterAll(async () => {
  await server.close();
});

const KEYS = {
  a: {
    apiKey: 'sk_store_a',
    apiKeyId: '01JKEYA',
    webhookSecret: `whsec_${Buffer.from('secret-a').toString('base64')}`,
  },
  b: {
    apiKey: 'sk_store_b',
    apiKeyId: '01JKEYB',
    webhookSecret: `whsec_${Buffer.from('secret-b').toString('base64')}`,
  },
};
server.addKey(KEYS.a);
server.addKey(KEYS.b);

const liveStore = (id: StoreId, code: string, account: { apiKeyId: string; bankAccountId?: string }) => {
  const entryCode = EntryCode.parse(code);
  if (!entryCode.ok) throw new Error('setup');
  const registered = Store.register({
    id,
    name: `Tienda ${code}`,
    branch: null,
    entryCode: entryCode.value,
    paymentMode: 'live',
    now: clock.now(),
  });
  const linked = paymentAccount({
    provider: 'pey',
    secretRef: `store/${id}/pey`,
    connectedAt: clock.now(),
    ...account,
  });
  if (!registered.ok || !linked.ok) throw new Error('setup');
  return registered.value.connectPaymentAccount(linked.value);
};

const setup = async () => {
  const secrets = new InMemorySecretStore();
  const logger = new MemoryLogger();
  const put = async (id: StoreId, key: { apiKey: string; webhookSecret: string }) => {
    await secrets.put(`store/${id}/pey/api-key`, key.apiKey);
    await secrets.put(`store/${id}/pey/webhook-secret`, key.webhookSecret);
  };
  const factory = new PeyGatewayFactory({
    baseUrl: server.url,
    secrets,
    clock,
    ids: new SequentialIds('f'),
    logger,
    gatewayOptions: { maxRetries: 0 },
  });
  return { secrets, logger, put, factory };
};

const A = liveStore(storeId('store-a'), 'tienda-a', { apiKeyId: KEYS.a.apiKeyId, bankAccountId: '01JBANKA' });
const B = liveStore(storeId('store-b'), 'tienda-b', { apiKeyId: KEYS.b.apiKeyId });

describe('PeyGatewayFactory', () => {
  it("charges each store with its own key, and only A's charges name A's bank account", async () => {
    const { put, factory } = await setup();
    await put(A.id, KEYS.a);
    await put(B.id, KEYS.b);
    const gatewayA = await factory.forStore(A);
    const gatewayB = await factory.forStore(B);
    if (!gatewayA || !gatewayB) throw new Error('expected gateways');

    const before = server.calls.length;
    expect((await gatewayA.createRequest(validRequest({ idempotencyKey: 'a-1' }))).ok).toBe(true);
    expect((await gatewayB.createRequest(validRequest({ idempotencyKey: 'b-1' }))).ok).toBe(true);
    const [callA, callB] = server.calls.slice(before);
    expect(callA?.auth).toBe(`Bearer ${KEYS.a.apiKey}`);
    expect(callA?.body).toMatchObject({ bankAccountId: '01JBANKA' });
    expect(callB?.auth).toBe(`Bearer ${KEYS.b.apiKey}`);
    expect(callB?.body).not.toHaveProperty('bankAccountId');
  });

  it("verifies a store's webhooks with its own secret only", async () => {
    const { put, factory } = await setup();
    await put(A.id, KEYS.a);
    await put(B.id, KEYS.b);
    const gatewayA = await factory.forStore(A);
    const gatewayB = await factory.forStore(B);
    if (!gatewayA || !gatewayB) throw new Error('expected gateways');
    const created = await gatewayA.createRequest(validRequest({ idempotencyKey: 'a-2' }));
    if (!created.ok) throw new Error('setup');

    const webhook = server.settle(created.value.id);
    const parsed = gatewayA.parseWebhook(webhook);
    expect(parsed.ok && parsed.value.accountId).toBe(KEYS.a.apiKeyId);
    expect(gatewayB.parseWebhook(webhook)).toEqual({ ok: false, error: 'invalid-signature' });
  });

  it('reuses a store gateway until its credentials change, then never uses the stale one', async () => {
    const { put, factory } = await setup();
    await put(A.id, KEYS.a);
    const first = await factory.forStore(A);
    expect(await factory.forStore(A)).toBe(first);

    await put(A.id, { apiKey: 'sk_store_a_rotated', webhookSecret: KEYS.a.webhookSecret });
    const rotated = await factory.forStore(A);
    expect(rotated).not.toBe(first);
    const before = server.calls.length;
    await rotated?.createRequest(validRequest({ idempotencyKey: 'a-3' }));
    expect(server.calls[before]?.auth).toBe('Bearer sk_store_a_rotated');

    const account = A.paymentAccount;
    if (!account) throw new Error('setup');
    const otherBank = A.connectPaymentAccount({ ...account, bankAccountId: '01JBANKA2' });
    expect(await factory.forStore(otherBank)).not.toBe(rotated);
  });

  it("never reads another store's credentials, even from a record written by hand", async () => {
    const { logger, put, factory } = await setup();
    await put(A.id, KEYS.a);
    const account = A.paymentAccount;
    if (!account) throw new Error('setup');
    // B's record claims A's credentials (bypassing Store.connectPaymentAccount).
    const hijack = Store.restore({
      ...B.toSnapshot(),
      paymentAccount: { ...account, secretRef: `store/${A.id}/pey` },
    });
    expect(await factory.forStore(hijack)).toBeNull();
    expect(logger.entries.at(-1)).toMatchObject({
      level: 'error',
      message: 'store payment account points at foreign credentials',
      context: { storeId: 'store-b', secretRef: 'store/store-a/pey' },
    });
  });

  it('answers null without credentials or account, and never logs credential values', async () => {
    const { secrets, logger, put, factory } = await setup();
    expect(await factory.forStore(A)).toBeNull();
    await put(A.id, KEYS.a);
    await secrets.delete(`store/${A.id}/pey/webhook-secret`);
    expect(await factory.forStore(A)).toBeNull();
    expect(await factory.forStore(A.disconnectPaymentAccount())).toBeNull();

    expect(logger.entries.at(-1)).toMatchObject({
      message: 'store payment credentials unavailable',
      context: {
        storeId: 'store-a',
        secretRef: 'store/store-a/pey',
        apiKey: 'ok',
        webhookSecret: 'not-found',
      },
    });
    const logged = JSON.stringify(logger.entries);
    expect(logged).not.toContain(KEYS.a.apiKey);
    expect(logged).not.toContain(KEYS.a.webhookSecret);
  });
});

describe('PeyGatewayFactory rotation overlap (#109)', () => {
  const rotatedKey = {
    apiKey: 'sk_store_a_rotated',
    apiKeyId: '01JKEYAROTATED',
    webhookSecret: `whsec_${Buffer.from('secret-a-rotated').toString('base64')}`,
  };
  server.addKey(rotatedKey);

  const base = () => {
    const secrets = new InMemorySecretStore();
    const logger = new MemoryLogger();
    const clock = new FixedClock('2026-12-02T12:00:00.000Z');
    const factory = new PeyGatewayFactory({
      baseUrl: server.url,
      secrets,
      clock,
      ids: new SequentialIds('r'),
      logger,
      gatewayOptions: { maxRetries: 0 },
    });
    return { secrets, logger, clock, factory };
  };

  const rotatedStore = (retiredAt: Date): Store => {
    const account = A.paymentAccount;
    if (!account) throw new Error('setup');
    const rotated = rotatePaymentAccountSecrets(account, {
      apiKeyId: rotatedKey.apiKeyId,
      bankAccountId: '01JBANKA',
      codiStatus: 'ACTIVE',
      now: retiredAt,
    });
    return A.connectPaymentAccount(rotated);
  };

  const putRotatedPair = async (secrets: InMemorySecretStore): Promise<void> => {
    await secrets.put(`store/${A.id}/pey/api-key`, rotatedKey.apiKey);
    await secrets.put(`store/${A.id}/pey/webhook-secret`, rotatedKey.webhookSecret);
    await secrets.put(`store/${A.id}/pey/webhook-secret.previous`, KEYS.a.webhookSecret);
  };

  it('builds the gateway with the retired secret too, and verifies an in-flight delivery with it', async () => {
    const { secrets, clock, factory } = await base();
    const retiredAt = new Date(clock.now().getTime() - 60_000);
    const store = rotatedStore(retiredAt);
    await putRotatedPair(secrets);

    const gateway = await factory.forStore(store);
    if (!gateway) throw new Error('expected gateway');

    const created = await gateway.createRequest(validRequest({ idempotencyKey: 'rot-1' }));
    if (!created.ok) throw new Error('setup');
    // Charging always reads the current api-key: the retired key is never used.
    expect(server.calls.at(-1)?.auth).toBe(`Bearer ${rotatedKey.apiKey}`);

    const genuine = server.settle(created.value.id);
    const inFlight = server.signedWebhook(genuine.body, KEYS.a.webhookSecret);
    const parsed = gateway.parseWebhook(inFlight);
    expect(parsed.ok && parsed.value).toMatchObject({ verifiedWith: 'previous' });
  });

  it('rebuilds the gateway when the retired pair changes, so a cached one cannot accept a stale secret', async () => {
    const { secrets, clock, factory } = await base();
    const retiredAt = new Date(clock.now().getTime() - 60_000);
    const withPrevious = rotatedStore(retiredAt);
    await putRotatedPair(secrets);
    const cached = await factory.forStore(withPrevious);
    if (!cached) throw new Error('expected gateway');

    // The scheduled cleanup dropped the retired secret and cleared the instant.
    const account = withPrevious.paymentAccount;
    if (!account) throw new Error('setup');
    const cleaned = withPrevious.connectPaymentAccount(clearPreviousWebhookSecret(account));
    const fresh = await factory.forStore(cleaned);
    expect(fresh).not.toBe(cached);
    if (!fresh) throw new Error('expected gateway');

    const created = await cached.createRequest(validRequest({ idempotencyKey: 'rot-2' }));
    if (!created.ok) throw new Error('setup');
    const genuine = server.settle(created.value.id);
    const inFlight = server.signedWebhook(genuine.body, KEYS.a.webhookSecret);
    expect(cached.parseWebhook(inFlight)).toMatchObject({ ok: true });
    // The new gateway only knows the current secret.
    expect(fresh.parseWebhook(inFlight)).toEqual({ ok: false, error: 'invalid-signature' });
  });

  it('keeps charging with the current key when the retired ref is already gone, and logs no secret', async () => {
    const { secrets, logger, clock, factory } = await base();
    const retiredAt = new Date(clock.now().getTime() - 60_000);
    const store = rotatedStore(retiredAt);
    await secrets.put(`store/${A.id}/pey/api-key`, rotatedKey.apiKey);
    await secrets.put(`store/${A.id}/pey/webhook-secret`, rotatedKey.webhookSecret);

    const gateway = await factory.forStore(store);
    if (!gateway) throw new Error('expected gateway');
    const created = await gateway.createRequest(validRequest({ idempotencyKey: 'rot-missing' }));
    expect(created.ok).toBe(true);
    expect(server.calls.at(-1)?.auth).toBe(`Bearer ${rotatedKey.apiKey}`);

    const logged = JSON.stringify(logger.entries);
    expect(logged).not.toContain(rotatedKey.apiKey);
    expect(logged).not.toContain(rotatedKey.webhookSecret);
    expect(logged).not.toContain(KEYS.a.webhookSecret);
  });
});
