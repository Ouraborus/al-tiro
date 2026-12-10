import { PaymentAccountDto } from '@al-tiro/contracts';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { composeApp, type ComposedApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { registerStore } from '../support/registered-store.js';
import { authorization, client, listen, signUpMerchant } from './support.js';

const API_KEY = 'key_secret_value_team';
const WEBHOOK_SECRET = 'whsec_secret_value_team';

/**
 * #340: the team's real store is no longer a boot fixture. A seller signs up, registers it at
 * `/alta` (`POST /v1/stores`) with the code `katia`, and only the live-payments allowlist decides
 * whether connecting its pey account makes it charge for real.
 */
describe('the team store registered through the app (#340)', () => {
  const servers: { stop(): Promise<void> }[] = [];
  const apps: ComposedApp[] = [];
  afterEach(async () => {
    for (const server of servers.splice(0)) await server.stop();
    for (const app of apps.splice(0)) await app.close();
  });

  const boot = async (env: NodeJS.ProcessEnv, repositories = inMemoryRepositories()) => {
    const clock = new FixedClock('2026-12-09T12:00:00.000Z');
    const ids = new SequentialIds('t');
    const logger = new MemoryLogger();
    const composed = composeApp(loadConfig(env), { clock, ids, logger, repositories });
    apps.push(composed);
    await composed.ready;
    const address = await listen(composed.app);
    servers.push(address);
    return { composed, ...address, clock, logger };
  };

  const connect = (
    http: ReturnType<typeof client>,
    merchant: { readonly token: string },
    storeId: string,
    overrides: Record<string, unknown> = {},
  ) =>
    http.patch(
      `/v1/merchant/stores/${storeId}/payment-account`,
      { apiKey: API_KEY, webhookSecret: WEBHOOK_SECRET, ...overrides },
      authorization(merchant.token),
    );

  it('registers "katia" as a seller and charges for real when the allowlist names its id', async () => {
    // One boot registers the store the way the PWA does; the next boots with that id in the
    // allowlist, which is the runbook step that follows the registration.
    const first = await boot({});
    const seller = await signUpMerchant(client(first.baseUrl));
    const store = await registerStore(client(first.baseUrl), seller, {
      name: 'Tienda de Katia',
      entryCode: 'katia',
    });
    expect(store.entryCode).toBe('katia');

    const second = await boot({ LIVE_PAYMENT_STORES: store.id }, first.composed.repositories);
    second.composed.fakePaymentAccountVerifier?.setCodiStatus('01JBANKTEAM', 'ACTIVE');
    const connected = await connect(client(second.baseUrl), seller, store.id, {
      apiKeyId: '01JKEYTEAM',
      bankAccountId: '01JBANKTEAM',
    });
    expect(connected.status).toBe(200);
    expect(PaymentAccountDto.parse(connected.body)).toMatchObject({
      storeId: store.id,
      connected: true,
      codiStatus: 'ACTIVE',
      paymentMode: 'live',
      livePaymentsAllowed: true,
    });
    // The merchant's key is stored in the (encrypted, in tests in-memory) secret store, never echoed.
    expect(JSON.stringify(connected.body)).not.toContain(API_KEY);
    expect(await second.composed.secrets.get(`store/${store.id}/pey/api-key`)).toEqual({
      ok: true,
      value: API_KEY,
    });
  });

  it('registers "katia" and stays simulated while the allowlist does not name the store', async () => {
    const server = await boot({}); // unset: no store may charge real money.
    const http = client(server.baseUrl);
    const seller = await signUpMerchant(http);
    const store = await registerStore(http, seller, { name: 'Tienda de Katia', entryCode: 'katia' });
    server.composed.fakePaymentAccountVerifier?.setCodiStatus('01JBANKTEAM', 'ACTIVE');

    const connected = await connect(http, seller, store.id, { bankAccountId: '01JBANKTEAM' });
    expect(connected.status).toBe(200);
    expect(PaymentAccountDto.parse(connected.body)).toMatchObject({
      storeId: store.id,
      connected: true,
      codiStatus: 'ACTIVE',
      paymentMode: 'demo',
      livePaymentsAllowed: false,
      apiKeyId: null,
      bankAccountId: null,
    });
    // The deployment's verifier (pey in production) is never called and nothing is stored.
    expect(server.composed.fakePaymentAccountVerifier?.calls).toBe(0);
    expect(await server.composed.secrets.get(`store/${store.id}/pey/api-key`)).toEqual({
      ok: false,
      error: 'not-found',
    });
  });
});
