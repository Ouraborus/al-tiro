import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { signStandardWebhook } from '../../src/adapters/payments/pey/standard-webhooks.js';
import type { Repositories } from '../../src/application/ports/repositories/index.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { connectStoreAccount, registerStoreDirect } from '../support/registered-store.js';
import { errorCode, listen } from './support.js';

const WEBHOOK_SECRET = `whsec_${Buffer.from('al-tiro-routing-test').toString('base64')}`;
const OTHER_SECRET = `whsec_${Buffer.from('somebody-else').toString('base64')}`;
const KEY_ID = '01JTEAMKEY';

const productionEnv = (extra: Record<string, string> = {}) => ({
  ADAPTERS: 'production',
  APP_ENV: 'debug',
  RECEIPT_HMAC_SECRET: 'x'.repeat(40),
  PEY_API_KEY: 'deployment-key',
  PEY_WEBHOOK_SECRET: WEBHOOK_SECRET,
  // Production boots only with the encrypted merchant-secret store (#177).
  SECRETS_MASTER_KEY: Buffer.alloc(32, 6).toString('base64'),
  ...extra,
});

/**
 * A pey CoDi delivery for a payment this deployment never created: once authenticated for a
 * store, it is acknowledged and ignored. That isolates routing and verification from settlement
 * (covered by the use-case tests).
 */
const peyDelivery = (clock: FixedClock, payload: Record<string, unknown>, secret = WEBHOOK_SECRET) => {
  const body = JSON.stringify({
    type: 'codi.pn.payment_received',
    amount: 1,
    datePaid: Math.floor(clock.now().getTime() / 1_000),
    transactionId: '01JTX',
    metadata: { externalMetadata: { checkoutId: 'co-unknown' } },
    numRef: '0',
    ...payload,
  });
  const id = 'msg_1';
  const timestamp = Math.floor(clock.now().getTime() / 1_000);
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': signStandardWebhook({ secret, id, timestamp, body }),
    },
  };
};

describe('pey webhook routing by apiKeyId', () => {
  let stop: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await stop?.();
    stop = null;
  });

  const boot = async (env: Record<string, string> = {}) => {
    const clock = new FixedClock('2026-12-02T12:00:00.000Z');
    const logger = new MemoryLogger();
    const repos: Repositories = inMemoryRepositories();
    const ids = new SequentialIds('r');
    const composed = composeApp(loadConfig(productionEnv(env)), {
      clock,
      ids,
      logger,
      repositories: repos,
    });
    await composed.ready;
    const server = await listen(composed.app);
    stop = server.stop;
    const post = (path: string, delivery: { body: string; headers: Record<string, string> }) =>
      fetch(`${server.baseUrl}${path}`, { method: 'POST', headers: delivery.headers, body: delivery.body });
    // Since #340 the real store is registered through the app, not seeded at boot.
    const store = await registerStoreDirect(
      { stores: repos.stores, catalog: repos.catalog, clock, ids },
      { name: 'Tienda del equipo', entryCode: 'equipo' },
    );
    const connect = (credentials: { apiKeyId?: string | null } = {}) =>
      connectStoreAccount({ stores: repos.stores, secrets: composed.secrets }, store, {
        apiKey: 'key_secret_value_routing',
        webhookSecret: WEBHOOK_SECRET,
        apiKeyId: credentials.apiKeyId === undefined ? KEY_ID : credentials.apiKeyId,
        bankAccountId: '01JBANKROUTING',
        codiStatus: 'ACTIVE',
      });
    return { clock, logger, repos, post, store, connect };
  };

  it('routes a delivery by its apiKeyId to the store that owns the account', async () => {
    const { clock, logger, post, store, connect } = await boot({ LIVE_PAYMENT_STORES: '*' });
    await connect();

    // The key id, not the URL, decides the store: a delivery to the demo store's old URL still
    // lands on the team's registered store.
    const routed = await post('/v1/webhooks/payments/store-demo', peyDelivery(clock, { apiKeyId: KEY_ID }));
    expect(routed.status).toBe(204);
    expect(
      logger.entries.find((entry) => entry.message === 'webhook routed by payment account')?.context,
    ).toMatchObject({
      pathStoreId: 'store-demo',
      storeId: store.id,
      apiKeyId: KEY_ID,
    });

    const generic = await post('/v1/webhooks/payments', peyDelivery(clock, { apiKeyId: KEY_ID }));
    expect(generic.status).toBe(204);
  });

  it('refuses forged or unroutable deliveries', async () => {
    const { clock, post, connect } = await boot({ LIVE_PAYMENT_STORES: '*' });
    await connect();

    const forged = await post(
      '/v1/webhooks/payments',
      peyDelivery(clock, { apiKeyId: KEY_ID }, OTHER_SECRET),
    );
    expect([forged.status, errorCode(await forged.json())]).toEqual([401, 'invalid-webhook']);

    const anonymous = await post('/v1/webhooks/payments', peyDelivery(clock, {}));
    expect([anonymous.status, errorCode(await anonymous.json())]).toEqual([401, 'invalid-webhook']);

    const unknown = await post('/v1/webhooks/payments', peyDelivery(clock, { apiKeyId: '01JNOBODY' }));
    // Same answer as a forged one: the endpoint does not reveal which keys are registered.
    expect([unknown.status, errorCode(await unknown.json())]).toEqual([401, 'invalid-webhook']);
  });

  it('falls back to the store in the URL while the account has no key id', async () => {
    const { clock, logger, post, store, connect } = await boot({ LIVE_PAYMENT_STORES: '*' });
    await connect({ apiKeyId: null });

    const atStore = await post(`/v1/webhooks/payments/${store.id}`, peyDelivery(clock, { apiKeyId: KEY_ID }));
    // A delivery that claims an unknown key is logged for the operator and falls back to the
    // store in the URL, whose own secret still verifies it: the claim never picks another store.
    expect(atStore.status).toBe(204);
    expect(
      logger.entries.find((entry) => entry.message === 'webhook for an unregistered payment account')
        ?.context,
    ).toMatchObject({
      apiKeyId: KEY_ID,
      pathStoreId: store.id,
    });

    // Without a claimed key the URL routes the delivery, and the account's own secret verifies it.
    const atStoreWithoutClaim = await post(
      `/v1/webhooks/payments/${store.id}`,
      peyDelivery(clock, { apiKeyId: undefined }),
    );
    expect(atStoreWithoutClaim.status).toBe(204);
  });

  it('rejects a malformed PEY_API_KEY_ID at boot', () => {
    expect(() => loadConfig(productionEnv({ PEY_API_KEY_ID: 'not a key' }))).toThrow(/PEY_API_KEY_ID/);
  });
});
