import {
  EntryCode,
  Store,
  merchantId,
  ok,
  paymentAccount,
  storeId,
  type CodiStatus,
  type StoreId,
} from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AllowAllLivePayments,
  AllowlistLivePayments,
} from '../../../src/adapters/payments/live-payments-policies.js';
import { BankAccountUpdatedHint } from '../../../src/adapters/payments/bank-account-updated-hint.js';
import { FakePaymentAccountWebhookParsers } from '../../../src/adapters/payments/fake-payment-account-webhook-parsers.js';
import { FAKE_SIGNATURE_HEADER } from '../../../src/adapters/payments/fake-payment-gateway.js';
import { signHmacSha256 } from '../../../src/adapters/payments/webhook-signature.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type {
  BankAccountUpdatedEvent,
  PaymentAccountWebhookParsers,
} from '../../../src/application/ports/payment-account-webhook.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { HandleBankAccountWebhook } from '../../../src/application/use-cases/payments/handle-bank-account-webhook.js';

const SECRET = 'whsec_fake_account_webhook';
const STORE = storeId('store-ejemplo');
const OTHER_STORE = storeId('store-other');
const KEY_ID = '01JKEY';
const BANK_ID = '01JBANK';

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

const body = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    id: 'evt-account-1',
    type: 'bank.account.updated',
    bankAccountId: BANK_ID,
    ownerType: 'API_KEY',
    ownerId: KEY_ID,
    codiStatus: 'ACTIVE',
    ...overrides,
  });

const delivery = (payload: string, secret = SECRET) => ({
  headers: { [FAKE_SIGNATURE_HEADER]: signHmacSha256(secret, payload) },
  body: payload,
});

const previousKeyEvent = (
  options: { verifiedWith?: 'current' | 'previous' } = {},
): BankAccountUpdatedEvent => ({
  type: 'bank.account.updated',
  eventId: 'evt_retired_key',
  bankAccountId: BANK_ID,
  apiKeyId: '01JOLDKEY',
  codiStatus: 'ACTIVE',
  verifiedWith: options.verifiedWith ?? 'previous',
});

describe('HandleBankAccountWebhook', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let logs: { message: string; context: Record<string, unknown> }[];
  let handler: HandleBankAccountWebhook;

  const logger: Logger = {
    info: (message, context = {}) => logs.push({ message, context }),
    warn: (message, context = {}) => logs.push({ message, context }),
    error: (message, context = {}) => logs.push({ message, context }),
  };

  const saveStore = async (
    id: StoreId,
    options: {
      code: string;
      apiKeyId?: string | null;
      bankAccountId?: string | null;
      codiStatus?: CodiStatus | null;
      mode?: 'demo' | 'live';
      suspension?: 'key-rejected' | 'account-error' | 'merchant' | null;
      owner?: string | null;
    },
  ): Promise<void> => {
    const registered = Store.register({
      id,
      name: `Tienda ${options.code}`,
      branch: null,
      entryCode: unwrapCode(options.code),
      paymentMode: options.mode ?? 'demo',
      ...(options.owner === undefined
        ? {}
        : { merchantId: options.owner ? merchantId(options.owner) : null }),
      now: new Date('2026-12-01T10:00:00.000Z'),
    });
    if (!registered.ok) throw new Error(registered.error);
    const account = paymentAccount({
      provider: 'pey',
      secretRef: `store/${id}/pey`,
      apiKeyId: options.apiKeyId === undefined ? KEY_ID : options.apiKeyId,
      bankAccountId: options.bankAccountId === undefined ? BANK_ID : options.bankAccountId,
      codiStatus: options.codiStatus ?? 'PENDING',
      connectedAt: new Date(0),
    });
    if (!account.ok) throw new Error(account.error);
    let store = registered.value.connectPaymentAccount(account.value);
    if (options.suspension) store = store.suspend(options.suspension, new Date('2026-12-01T11:00:00.000Z'));
    await repos.stores.save(store);
  };

  const current = async (id: StoreId = STORE) => {
    const store = await repos.stores.findById(id);
    if (!store) throw new Error('missing store');
    return store;
  };

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock('2026-12-02T12:00:00.000Z');
    logs = [];
    handler = new HandleBankAccountWebhook({
      repos,
      parsers: new FakePaymentAccountWebhookParsers({ webhookSecret: SECRET }),
      hint: new BankAccountUpdatedHint(),
      clock,
      logger,
      livePayments: new AllowAllLivePayments(),
    });
  });

  it('applies the status to the store its key id claims', async () => {
    await saveStore(STORE, { code: 'katia-tienda' });

    expect(await handler.execute(null, delivery(body()))).toEqual({ status: 'applied' });

    const store = await current();
    expect(store.paymentAccount).toMatchObject({ codiStatus: 'ACTIVE', apiKeyId: KEY_ID });
    // ACTIVE does not flip the store live: refresh/connect decide from a valid key + status.
    expect(store.paymentMode).toBe('demo');
    expect(store.isSuspended).toBe(false);
    expect(logs.find((l) => l.message === 'payment account updated by webhook')?.context).toMatchObject({
      storeId: STORE,
      apiKeyId: KEY_ID,
      bankAccountId: BANK_ID,
      codiStatus: 'ACTIVE',
      suspensionReason: null,
    });
  });

  it('routes by bank account id when the delivery names no key', async () => {
    await saveStore(STORE, { code: 'katia-tienda' });

    const result = await handler.execute(null, delivery(body({ ownerType: undefined, ownerId: undefined })));
    expect(result).toEqual({ status: 'applied' });
    expect((await current()).paymentAccount?.codiStatus).toBe('ACTIVE');
  });

  it('adopts the bank account id when the merchant connected the key without one', async () => {
    await saveStore(STORE, { code: 'katia-tienda', bankAccountId: null });

    expect(await handler.execute(null, delivery(body()))).toEqual({ status: 'applied' });
    expect((await current()).paymentAccount?.bankAccountId).toBe(BANK_ID);
  });

  it('suspends the account with account-error when pey reports ERROR', async () => {
    await saveStore(STORE, { code: 'katia-tienda', mode: 'live', codiStatus: 'ACTIVE' });

    expect(await handler.execute(null, delivery(body({ codiStatus: 'ERROR' })))).toEqual({
      status: 'applied',
    });

    const store = await current();
    expect(store.isSuspended).toBe(true);
    expect(store.suspensionReason).toBe('account-error');
    expect(store.paymentAccount?.suspendedAt).toEqual(clock.now());
    expect(store.paymentAccount?.codiStatus).toBe('ERROR');
    // No charge can happen while suspended, and the store falls back to the simulated provider.
    expect(store.paymentMode).toBe('demo');
    // The account is kept: the merchant fixes the data in pey and reviews again.
    expect(store.paymentAccount?.apiKeyId).toBe(KEY_ID);
  });

  it('clears an account-error suspension on ACTIVE, but keeps the store simulated', async () => {
    await saveStore(STORE, { code: 'katia-tienda', suspension: 'account-error', codiStatus: 'ERROR' });

    expect(await handler.execute(null, delivery(body({ codiStatus: 'ACTIVE' })))).toEqual({
      status: 'applied',
    });

    const store = await current();
    expect(store.isSuspended).toBe(false);
    expect(store.suspensionReason).toBeNull();
    expect(store.paymentMode).toBe('demo');
  });

  it('does not clear a key-rejected suspension: the merchant has to reconnect', async () => {
    await saveStore(STORE, { code: 'katia-tienda', suspension: 'key-rejected' });

    expect(await handler.execute(null, delivery(body({ codiStatus: 'ACTIVE' })))).toEqual({
      status: 'applied',
    });

    const store = await current();
    expect(store.isSuspended).toBe(true);
    expect(store.suspensionReason).toBe('key-rejected');
    // The verified status is still recorded.
    expect(store.paymentAccount?.codiStatus).toBe('ACTIVE');
  });

  it('is idempotent: repeating the same delivery changes nothing', async () => {
    await saveStore(STORE, { code: 'katia-tienda' });

    expect(await handler.execute(null, delivery(body()))).toEqual({ status: 'applied' });
    expect(await handler.execute(null, delivery(body()))).toEqual({ status: 'duplicate' });
    expect((await current()).paymentAccount?.codiStatus).toBe('ACTIVE');
  });

  it('reports a repeated ERROR as duplicate and keeps the first suspension instant', async () => {
    await saveStore(STORE, { code: 'katia-tienda', mode: 'live', codiStatus: 'ACTIVE' });

    expect(await handler.execute(null, delivery(body({ codiStatus: 'ERROR' })))).toEqual({
      status: 'applied',
    });
    const suspendedAt = (await current()).paymentAccount?.suspendedAt;
    expect(suspendedAt).toEqual(clock.now());

    clock.advance(60 * 60 * 1_000);
    expect(await handler.execute(null, delivery(body({ codiStatus: 'ERROR' })))).toEqual({
      status: 'duplicate',
    });

    const store = await current();
    expect(store.paymentAccount?.suspendedAt).toEqual(suspendedAt);
    expect(store.suspensionReason).toBe('account-error');
    expect(store.paymentAccount?.codiStatus).toBe('ERROR');
  });

  it('does not let an ERROR replace a key-rejected suspension, and ACTIVE cannot clear it', async () => {
    await saveStore(STORE, { code: 'katia-tienda', suspension: 'key-rejected', codiStatus: 'PENDING' });
    const suspendedAt = new Date('2026-12-01T11:00:00.000Z');

    // The delivery is a no-op: the account already cannot charge, and a bank-account status must
    // not downgrade the reason to account-error (an ACTIVE would later clear it, ADR-0009).
    expect(await handler.execute(null, delivery(body({ codiStatus: 'ERROR' })))).toEqual({
      status: 'duplicate',
    });
    let store = await current();
    expect(store.suspensionReason).toBe('key-rejected');
    expect(store.paymentAccount?.suspendedAt).toEqual(suspendedAt);
    expect(store.paymentAccount?.codiStatus).toBe('PENDING');

    // ACTIVE after the ignored ERROR still records the status but never clears the suspension.
    expect(await handler.execute(null, delivery(body({ codiStatus: 'ACTIVE' })))).toEqual({
      status: 'applied',
    });
    store = await current();
    expect(store.suspensionReason).toBe('key-rejected');
    expect(store.paymentAccount?.suspendedAt).toEqual(suspendedAt);
    expect(store.paymentAccount?.codiStatus).toBe('ACTIVE');
  });

  it('acknowledges a delivery for an unknown store and logs the claimed ids only', async () => {
    await saveStore(STORE, { code: 'katia-tienda' });

    expect(
      await handler.execute(null, delivery(body({ ownerId: '01JNOBODY', bankAccountId: '01JNOBANK' }))),
    ).toEqual({ status: 'ignored' });
    expect(logs.map((l) => l.message)).toContain('account webhook for an unregistered payment key');

    // Nothing was written for the known store either.
    expect((await current()).paymentAccount?.codiStatus).toBe('PENDING');
  });

  it('rejects a delivery signed with the wrong secret', async () => {
    await saveStore(STORE, { code: 'katia-tienda' });

    expect(await handler.execute(null, delivery(body(), 'whsec_intruder'))).toEqual({
      status: 'rejected',
      reason: 'invalid-webhook',
    });
    expect((await current()).paymentAccount?.codiStatus).toBe('PENDING');
  });

  it("never applies a delivery for another bank account than the store's", async () => {
    await saveStore(STORE, { code: 'katia-tienda' });

    expect(await handler.execute(null, delivery(body({ bankAccountId: '01JOTHERBANK' })))).toEqual({
      status: 'ignored',
    });
    expect(logs.map((l) => l.message)).toContain('account webhook for another bank account');
    expect((await current()).paymentAccount?.bankAccountId).toBe(BANK_ID);
  });

  it('ignores a verified delivery of another webhook family', async () => {
    await saveStore(STORE, { code: 'katia-tienda' });

    expect(await handler.execute(null, delivery(body({ type: 'codi.pn.payment_received' })))).toEqual({
      status: 'ignored',
    });
  });

  it('ignores a store without a payment account, even from its own URL', async () => {
    const registered = Store.register({
      id: STORE,
      name: 'Tienda sin cuenta',
      branch: null,
      entryCode: unwrapCode('sin-cuenta'),
      paymentMode: 'demo',
      now: new Date(0),
    });
    if (!registered.ok) throw new Error(registered.error);
    await repos.stores.save(registered.value);

    expect(await handler.execute(STORE, delivery(body()))).toEqual({ status: 'ignored' });
    expect(logs.map((l) => l.message)).toContain('account webhook for a store without usable credentials');
  });

  it("keeps another merchant's store state untouched when the path names it", async () => {
    await saveStore(STORE, { code: 'katia-tienda', owner: 'merchant-a' });
    await saveStore(OTHER_STORE, {
      code: 'otra-tienda',
      owner: 'merchant-b',
      apiKeyId: null,
      bankAccountId: null,
    });

    // Signed with the katia store's secret, but the key claim belongs to STORE: STORE is edited,
    // never the store named by the URL.
    expect(await handler.execute(OTHER_STORE, delivery(body()))).toEqual({ status: 'applied' });
    expect((await current(STORE)).paymentAccount?.codiStatus).toBe('ACTIVE');
    expect((await current(OTHER_STORE)).paymentAccount?.codiStatus).toBe('PENDING');
  });

  it('accepts an ACTIVE from the retired key when the retired secret verified the delivery', async () => {
    await saveStore(STORE, { code: 'katia-tienda', apiKeyId: '01JNEWKEY' });
    // The retired secret authenticates a delivery that still names the previous key id; the
    // account is now on 01JNEWKEY, and the retired key must not be treated as a stranger.
    const parsers: PaymentAccountWebhookParsers = {
      forStore: async () => ok({ parse: () => ok(previousKeyEvent()) }),
    };
    const rotating = new HandleBankAccountWebhook({
      repos,
      parsers,
      hint: new BankAccountUpdatedHint(),
      clock,
      logger,
      livePayments: new AllowAllLivePayments(),
    });

    expect(await rotating.execute(null, delivery(body({ ownerId: '01JOLDKEY' })))).toEqual({
      status: 'applied',
    });
    expect((await current()).paymentAccount?.codiStatus).toBe('ACTIVE');
  });

  it('ignores a delivery claiming another key when the current secret verified it', async () => {
    await saveStore(STORE, { code: 'katia-tienda', apiKeyId: '01JNEWKEY' });
    const parsers: PaymentAccountWebhookParsers = {
      forStore: async () => ok({ parse: () => ok(previousKeyEvent({ verifiedWith: 'current' })) }),
    };
    const rotating = new HandleBankAccountWebhook({
      repos,
      parsers,
      hint: new BankAccountUpdatedHint(),
      clock,
      logger,
      livePayments: new AllowAllLivePayments(),
    });

    expect(await rotating.execute(null, delivery(body({ ownerId: '01JOLDKEY' })))).toEqual({
      status: 'ignored',
    });
    expect(logs.map((l) => l.message)).toContain('account webhook for another payment key');
    expect((await current()).paymentAccount?.codiStatus).toBe('PENDING');
  });
  // HACKATHON(#31): remove after Hackatón México 2026
  it('ignores a delivery for a store outside the live-payments allowlist, even with a surviving key', async () => {
    await saveStore(OTHER_STORE, { code: 'ajena-tienda' });
    const gated = new HandleBankAccountWebhook({
      repos,
      parsers: new FakePaymentAccountWebhookParsers({ webhookSecret: SECRET }),
      hint: new BankAccountUpdatedHint(),
      clock,
      logger,
      livePayments: new AllowlistLivePayments([STORE]),
    });

    expect(await gated.execute(null, delivery(body()))).toEqual({ status: 'ignored' });
    expect((await current(OTHER_STORE)).paymentAccount?.codiStatus).toBe('PENDING');
    expect(logs.map((l) => l.message)).toContain(
      'account webhook ignored for a store outside the live-payments allowlist',
    );
  });

  it('still applies a delivery for an allowlisted store', async () => {
    await saveStore(STORE, { code: 'katia-tienda' });
    const gated = new HandleBankAccountWebhook({
      repos,
      parsers: new FakePaymentAccountWebhookParsers({ webhookSecret: SECRET }),
      hint: new BankAccountUpdatedHint(),
      clock,
      logger,
      livePayments: new AllowlistLivePayments([STORE]),
    });

    expect(await gated.execute(null, delivery(body()))).toEqual({ status: 'applied' });
    expect((await current()).paymentAccount?.codiStatus).toBe('ACTIVE');
  });
});
