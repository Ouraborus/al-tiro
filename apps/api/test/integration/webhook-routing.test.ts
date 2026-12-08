import { storeId } from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { signStandardWebhook } from '../../src/adapters/payments/pey/standard-webhooks.js';
import type { Repositories } from '../../src/application/ports/repositories/index.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { errorCode, listen } from './support.js';

const WEBHOOK_SECRET = `whsec_${Buffer.from('al-tiro-routing-test').toString('base64')}`;
const OTHER_SECRET = `whsec_${Buffer.from('somebody-else').toString('base64')}`;
const KEY_ID = '01JKATIAKEY';

const productionEnv = (extra: Record<string, string> = {}) => ({
  ADAPTERS: 'production',
  APP_ENV: 'debug',
  RECEIPT_HMAC_SECRET: 'x'.repeat(40),
  STAFF_TOKENS: 'store-demo:demo-staff-token',
  PEY_API_KEY: 'key',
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

  const boot = async (env: Record<string, string>) => {
    const clock = new FixedClock('2026-12-02T12:00:00.000Z');
    const logger = new MemoryLogger();
    const repos: Repositories = inMemoryRepositories();
    const composed = composeApp(loadConfig(env), { clock, logger, repositories: repos });
    await composed.ready;
    const server = await listen(composed.app);
    stop = server.stop;
    const post = (path: string, delivery: { body: string; headers: Record<string, string> }) =>
      fetch(`${server.baseUrl}${path}`, { method: 'POST', headers: delivery.headers, body: delivery.body });
    return { clock, logger, repos, post };
  };

  it("links the real store to the deployment's key id at boot", async () => {
    const { repos } = await boot(productionEnv({ PEY_API_KEY_ID: KEY_ID }));
    expect((await repos.stores.findByApiKeyId(KEY_ID))?.id).toBe('store-katia');
    expect((await repos.stores.findById(storeId('store-demo')))?.paymentAccount).toBeNull();
  });

  it("verifies a delivery that reached the demo store's URL with the real store's secret", async () => {
    const { clock, logger, post } = await boot(productionEnv({ PEY_API_KEY_ID: KEY_ID }));

    const routed = await post('/v1/webhooks/payments/store-demo', peyDelivery(clock, { apiKeyId: KEY_ID }));
    expect(routed.status).toBe(204);
    expect(
      logger.entries.find((e) => e.message === 'webhook routed by payment account')?.context,
    ).toMatchObject({
      pathStoreId: 'store-demo',
      storeId: 'store-katia',
      apiKeyId: KEY_ID,
    });

    const generic = await post('/v1/webhooks/payments', peyDelivery(clock, { apiKeyId: KEY_ID }));
    expect(generic.status).toBe(204);
  });

  it('refuses forged or unroutable deliveries', async () => {
    const { clock, post } = await boot(productionEnv({ PEY_API_KEY_ID: KEY_ID }));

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

  it("keeps today's behaviour when the key id is not configured", async () => {
    const { clock, logger, repos, post } = await boot(productionEnv());
    // katia still has its account (its credentials come from the environment), without a key id.
    const katia = (await repos.stores.findById(storeId('store-katia')))?.paymentAccount;
    expect(katia).toMatchObject({ provider: 'pey', apiKeyId: null, secretRef: 'store/store-katia/pey' });

    const atDemo = await post('/v1/webhooks/payments/store-demo', peyDelivery(clock, { apiKeyId: KEY_ID }));
    expect([atDemo.status, errorCode(await atDemo.json())]).toEqual([401, 'invalid-webhook']);
    // The operator can read the key id to configure from the logs.
    expect(
      logger.entries.find((e) => e.message === 'webhook for an unregistered payment account')?.context,
    ).toMatchObject({
      apiKeyId: KEY_ID,
      pathStoreId: 'store-demo',
    });

    const atKatia = await post('/v1/webhooks/payments/store-katia', peyDelivery(clock, { apiKeyId: KEY_ID }));
    expect(atKatia.status).toBe(204);
  });

  it('rejects a malformed PEY_API_KEY_ID at boot', () => {
    expect(() => loadConfig(productionEnv({ PEY_API_KEY_ID: 'not a key' }))).toThrow(/PEY_API_KEY_ID/);
  });
});
