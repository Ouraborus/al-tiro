import {
  EntryCode,
  Money,
  Store,
  checkoutId,
  err,
  ok,
  paymentAccount,
  storeId,
  type Checkout,
  type StoreId,
} from '@al-tiro/domain';
import { DEMO_STORE, FixedClock, StaticPaymentGatewayResolver, aRequestedCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { PeyWebhookAccountHint } from '../../../src/adapters/payments/webhook-account-hints.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type { PaymentGateway, RawWebhook } from '../../../src/application/ports/payment-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import type {
  PaymentOutcome,
  PaymentSettlement,
} from '../../../src/application/services/payment-settlement.js';
import { HandlePaymentWebhook } from '../../../src/application/use-cases/payments/handle-payment-webhook.js';

/**
 * Routing by the provider account (pey's `apiKeyId`): the claim in the body picks whose secret
 * verifies the delivery; only a verified event for the store's own key settles its checkout.
 * The checkout under test belongs to `STORE_A` (`DEMO_STORE` in the builders).
 */
const STORE_A = DEMO_STORE;
const STORE_B = storeId('store-b');
const SECRET_A = 'secret-a';
const SECRET_B = 'secret-b';

/** A stand-in provider: the "signature" is the secret itself, the event carries `accountId`. */
const gatewaySignedWith = (secret: string, simulated = false): PaymentGateway => ({
  // The discriminator is explicit (required by the port since #397): the simulated provider's
  // deliveries only settle simulated checkouts, and a real store's gateway never claims to be it.
  simulated,
  createRequest: () => {
    throw new Error('not used');
  },
  getStatus: () => {
    throw new Error('not used');
  },
  parseWebhook: (webhook) => {
    if (webhook.headers['x-signature'] !== secret) return err('invalid-signature');
    const body = JSON.parse(webhook.body) as {
      apiKeyId?: string;
      verifiedAccount?: string;
      verifiedWith?: 'current' | 'previous';
    };
    return ok({
      type: 'paid',
      eventId: 'evt-1',
      checkoutId: checkoutId('co-1'),
      paymentRequestId: null,
      accountId: body.verifiedAccount ?? body.apiKeyId ?? null,
      amount: Money.of(5_300),
      reference: 'SPEI-1',
      occurredAt: new Date('2026-12-01T12:01:00.000Z'),
      ...(body.verifiedWith === undefined ? {} : { verifiedWith: body.verifiedWith }),
    });
  },
});

const delivery = (
  signedWith: string,
  body: { apiKeyId?: string; verifiedAccount?: string; verifiedWith?: 'current' | 'previous' } = {},
): RawWebhook => ({ headers: { 'x-signature': signedWith }, body: JSON.stringify(body) });

describe('HandlePaymentWebhook routing by provider account', () => {
  let repos: Repositories;
  let settled: { store: StoreId; outcome: PaymentOutcome }[];
  let logs: { message: string; context: Record<string, unknown> }[];

  const logger: Logger = {
    info: (message, context = {}) => logs.push({ message, context }),
    warn: (message, context = {}) => logs.push({ message, context }),
    error: (message, context = {}) => logs.push({ message, context }),
  };

  const settlement = {
    apply: async (checkout: Checkout, outcome: PaymentOutcome) => {
      settled.push({ store: checkout.storeId, outcome });
      return 'applied' as const;
    },
  } as unknown as PaymentSettlement;

  const handler = (simulatedStores: readonly StoreId[] = []) => {
    const gatewayFor = (id: StoreId, secret: string) =>
      gatewaySignedWith(secret, simulatedStores.includes(id));
    return new HandlePaymentWebhook({
      repos,
      gateways: new StaticPaymentGatewayResolver([
        [STORE_A, gatewayFor(STORE_A, SECRET_A)],
        [STORE_B, gatewayFor(STORE_B, SECRET_B)],
      ]),
      settlement,
      logger,
      accountHint: new PeyWebhookAccountHint(),
      clock: new FixedClock(),
    });
  };

  const saveStore = async (
    id: StoreId,
    code: string,
    apiKeyId: string | null,
    paymentMode: 'live' | 'demo' = 'live',
  ) => {
    const entryCode = EntryCode.parse(code);
    if (!entryCode.ok) throw new Error('setup');
    const registered = Store.register({
      id,
      name: `Tienda ${code}`,
      branch: null,
      entryCode: entryCode.value,
      paymentMode,
      now: new Date(0),
    });
    if (!registered.ok) throw new Error('setup');
    const account =
      apiKeyId &&
      paymentAccount({ provider: 'pey', secretRef: `store/${id}/pey`, apiKeyId, connectedAt: new Date(0) });
    if (account && !account.ok) throw new Error('setup');
    await repos.stores.save(
      account ? registered.value.connectPaymentAccount(account.value) : registered.value,
    );
  };

  beforeEach(async () => {
    repos = inMemoryRepositories();
    settled = [];
    logs = [];
    await repos.checkouts.save(aRequestedCheckout());
    await saveStore(STORE_A, 'tienda-a', 'key_a');
    await saveStore(STORE_B, 'tienda-b', 'key_b');
  });

  it('settles on the store-independent endpoint by the key the delivery carries', async () => {
    expect(await handler().execute(null, delivery(SECRET_A, { apiKeyId: 'key_a' }))).toEqual({
      status: 'applied',
    });
    expect(settled.map((s) => s.store)).toEqual([STORE_A]);
  });

  it("follows the key over the URL: the key's webhook may point at another store's path", async () => {
    expect(await handler().execute(STORE_B, delivery(SECRET_A, { apiKeyId: 'key_a' }))).toEqual({
      status: 'applied',
    });
    expect(settled.map((s) => s.store)).toEqual([STORE_A]);
    expect(logs.map((l) => l.message)).toContain('webhook routed by payment account');
  });

  it("rejects a claim of store A's key signed with store B's secret", async () => {
    expect(await handler().execute(STORE_B, delivery(SECRET_B, { apiKeyId: 'key_a' }))).toEqual({
      status: 'rejected',
      reason: 'invalid-webhook',
    });
    expect(settled).toHaveLength(0);
  });

  it("rejects a verified event that belongs to another key than the store's", async () => {
    const result = await handler().execute(
      null,
      delivery(SECRET_A, { apiKeyId: 'key_a', verifiedAccount: 'key_b' }),
    );
    expect(result).toEqual({ status: 'rejected', reason: 'invalid-webhook' });
    expect(logs.find((l) => l.message === 'webhook rejected')?.context['reason']).toBe('account-mismatch');
    expect(settled).toHaveLength(0);
  });

  it("never settles a checkout of another store, even with that store's valid delivery", async () => {
    expect(await handler().execute(null, delivery(SECRET_B, { apiKeyId: 'key_b' }))).toEqual({
      status: 'ignored',
    });
    expect(settled).toHaveLength(0);
  });

  it('refuses a delivery with no known key on the store-independent endpoint, like a bad signature', async () => {
    expect(await handler().execute(null, delivery(SECRET_A))).toEqual({
      status: 'rejected',
      reason: 'invalid-webhook',
    });
    expect(await handler().execute(null, delivery(SECRET_A, { apiKeyId: 'key_unknown' }))).toEqual({
      status: 'rejected',
      reason: 'invalid-webhook',
    });
    expect(logs.find((l) => l.message === 'webhook for an unregistered payment account')?.context).toEqual({
      apiKeyId: 'key_unknown',
      pathStoreId: null,
    });
  });

  it('falls back to the store in the URL, which still requires its own key', async () => {
    // Unknown key on a store that has one: verified with the path store's secret, then refused.
    expect(await handler().execute(STORE_A, delivery(SECRET_A, { apiKeyId: 'key_unknown' }))).toEqual({
      status: 'rejected',
      reason: 'invalid-webhook',
    });
    // No key at all (the simulated provider): the path decides, exactly as before.
    expect(await handler().execute(STORE_A, delivery(SECRET_A, { verifiedAccount: 'key_a' }))).toEqual({
      status: 'applied',
    });
  });

  it('settles a simulated checkout for a demo store without pey ids, and rejects a leftover key id (#31)', async () => {
    // A store outside LIVE_PAYMENT_STORES carries a simulated account with no pey ids (the boot and
    // maintenance purge drops legacy ones): its simulated provider stamps no account, so a
    // checkout created simulated settles (#397).
    await saveStore(STORE_A, 'tienda-a', null, 'demo');
    await repos.checkouts.save(aRequestedCheckout(undefined, { simulated: true }));
    expect(await handler([STORE_A]).execute(STORE_A, delivery(SECRET_A))).toEqual({
      status: 'applied',
    });
    expect(settled.map((s) => s.store)).toEqual([STORE_A]);
    // There is no demo exception any more: a store that still records a key id must see that key,
    // so a forged simulated event cannot settle it before the purge runs.
    await saveStore(STORE_A, 'tienda-a', 'key_a', 'demo');
    expect(await handler([STORE_A]).execute(STORE_A, delivery(SECRET_A))).toEqual({
      status: 'rejected',
      reason: 'invalid-webhook',
    });
  });

  it('keeps the legacy behaviour for a store without a linked account', async () => {
    await saveStore(STORE_A, 'tienda-a', null);
    expect(await handler().execute(STORE_A, delivery(SECRET_A))).toEqual({ status: 'applied' });
    expect(settled.map((s) => s.store)).toEqual([STORE_A]);
  });

  it('settles a pre-rotation charge whose delivery names the retired key, verified with its secret', async () => {
    // The merchant rotated: the store is on `key_new`, the delivery was created with `key_a`.
    await saveStore(STORE_A, 'tienda-a', 'key_new');

    const result = await handler().execute(
      STORE_A,
      delivery(SECRET_A, { apiKeyId: 'key_a', verifiedWith: 'previous' }),
    );
    expect(result).toEqual({ status: 'applied' });
    expect(settled.map((s) => s.store)).toEqual([STORE_A]);
    expect(logs.find((l) => l.message === 'webhook from the previous payment key')?.context).toMatchObject({
      storeId: STORE_A,
      apiKeyId: 'key_a',
      currentApiKeyId: 'key_new',
    });
  });

  it('still rejects a mismatched key when the current secret verified the delivery', async () => {
    await saveStore(STORE_A, 'tienda-a', 'key_new');

    expect(
      await handler().execute(STORE_A, delivery(SECRET_A, { apiKeyId: 'key_a', verifiedWith: 'current' })),
    ).toEqual({ status: 'rejected', reason: 'invalid-webhook' });
    expect(settled).toHaveLength(0);
  });

  it('ignores claims that are not plausible provider ids', async () => {
    await saveStore(STORE_A, 'tienda-a', null);
    // A non-id claim is not a lookup key: the path decides.
    expect(await handler().execute(STORE_A, delivery(SECRET_A, { apiKeyId: "x' OR 1=1 --" }))).toEqual({
      status: 'applied',
    });
  });
});
