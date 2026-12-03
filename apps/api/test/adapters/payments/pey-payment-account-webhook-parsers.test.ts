import { EntryCode, Store, clearPreviousWebhookSecret, paymentAccount, storeId } from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { PeyPaymentAccountWebhookParsers } from '../../../src/adapters/payments/pey-payment-account-webhook-parsers.js';
import { signStandardWebhook } from '../../../src/adapters/payments/pey/standard-webhooks.js';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import type { RawWebhook } from '../../../src/application/ports/payment-gateway.js';

const CLOCK = new FixedClock('2026-12-02T12:00:00.000Z');
const STORE = storeId('store-rotation');
const SECRET_REF = `store/${STORE}/pey`;
const CURRENT_SECRET = `whsec_${Buffer.from('current-webhook-secret').toString('base64')}`;
const RETIRED_SECRET = `whsec_${Buffer.from('retired-webhook-secret').toString('base64')}`;
const NEWER_SECRET = `whsec_${Buffer.from('newer-webhook-secret').toString('base64')}`;

const delivery = (secret: string, body = bankAccountBody()): RawWebhook => {
  const timestamp = Math.floor(CLOCK.now().getTime() / 1_000);
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'webhook-id': 'msg_rotation_1',
      'webhook-timestamp': String(timestamp),
      'webhook-signature': signStandardWebhook({ secret, id: 'msg_rotation_1', timestamp, body }),
    },
  };
};

function bankAccountBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: 'evt_rotation_1',
    type: 'bank.account.updated',
    bankAccountId: '01JBANK',
    name: 'Empresa SA de CV',
    ownerType: 'API_KEY',
    ownerId: '01JKEYNEW',
    codiStatus: 'ACTIVE',
    clabe: '012180001234567899',
    entity: 'BUSINESS',
    ...overrides,
  });
}

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

/** A store whose account says a rotation retired a webhook secret at `retiredAt`. */
const rotatedStore = (retiredAt: Date): Store => {
  const registered = Store.register({
    id: STORE,
    name: 'Abarrotes de Katia',
    branch: null,
    entryCode: unwrapCode('abarrotes-katia'),
    paymentMode: 'live',
    now: new Date('2026-12-01T10:00:00.000Z'),
  });
  if (!registered.ok) throw new Error('fixture');
  const account = paymentAccount({
    provider: 'pey',
    apiKeyId: '01JKEYNEW',
    secretRef: SECRET_REF,
    codiStatus: 'ACTIVE',
    connectedAt: new Date('2026-12-01T10:00:00.000Z'),
    webhookSecretRotatedAt: retiredAt,
    previousWebhookSecretRetiredAt: retiredAt,
  });
  if (!account.ok) throw new Error(account.error);
  return registered.value.connectPaymentAccount(account.value);
};

describe('PeyPaymentAccountWebhookParsers rotation overlap (#109)', () => {
  let secrets: InMemorySecretStore;
  let logger: MemoryLogger;
  let parsers: PeyPaymentAccountWebhookParsers;

  beforeEach(() => {
    secrets = new InMemorySecretStore();
    logger = new MemoryLogger();
    parsers = new PeyPaymentAccountWebhookParsers({ secrets, clock: CLOCK, logger });
  });

  it('reads the retired secret on every delivery, so a pre-rotation delivery still authenticates', async () => {
    const retiredAt = new Date(CLOCK.now().getTime() - 60_000);
    await secrets.put(`${SECRET_REF}/webhook-secret`, CURRENT_SECRET);
    await secrets.put(`${SECRET_REF}/webhook-secret.previous`, RETIRED_SECRET);

    const parser = await parsers.forStore(rotatedStore(retiredAt));
    if (!parser.ok) throw new Error(parser.error);

    const parsed = parser.value.parse(delivery(RETIRED_SECRET));
    expect(parsed.ok && parsed.value).toMatchObject({
      type: 'bank.account.updated',
      bankAccountId: '01JBANK',
      verifiedWith: 'previous',
    });
    expect(
      logger.entries.find((e) => e.message === 'account webhook verified with the previous webhook secret')
        ?.context,
    ).toMatchObject({ verifiedWith: 'previous', eventId: 'msg_rotation_1' });
    expect(JSON.stringify(logger.entries)).not.toContain(RETIRED_SECRET);
  });

  it('picks up a second rotation: the newer previous slot replaces the older one', async () => {
    const store = rotatedStore(new Date(CLOCK.now().getTime() - 60_000));
    await secrets.put(`${SECRET_REF}/webhook-secret`, CURRENT_SECRET);
    await secrets.put(`${SECRET_REF}/webhook-secret.previous`, RETIRED_SECRET);
    const before = await parsers.forStore(store);
    if (!before.ok) throw new Error(before.error);
    expect(before.value.parse(delivery(RETIRED_SECRET)).ok).toBe(true);

    // A second rotation inside the window overwrites the previous slot with the then-current
    // secret; the old pair no longer verifies.
    await secrets.put(`${SECRET_REF}/webhook-secret`, NEWER_SECRET);
    await secrets.put(`${SECRET_REF}/webhook-secret.previous`, CURRENT_SECRET);
    const after = await parsers.forStore(store);
    if (!after.ok) throw new Error(after.error);
    expect(after.value.parse(delivery(CURRENT_SECRET)).ok).toBe(true);
    expect(after.value.parse(delivery(RETIRED_SECRET))).toEqual({ ok: false, error: 'invalid-signature' });
  });

  it('rejects the retired secret once the account says the window closed and the cleanup dropped it', async () => {
    const retiredAt = new Date(CLOCK.now().getTime() - 60_000);
    await secrets.put(`${SECRET_REF}/webhook-secret`, CURRENT_SECRET);
    await secrets.put(`${SECRET_REF}/webhook-secret.previous`, RETIRED_SECRET);
    const account = rotatedStore(retiredAt).paymentAccount;
    if (!account) throw new Error('fixture');

    // What the cleanup leaves behind: the ref deleted and the instant cleared.
    await secrets.delete(`${SECRET_REF}/webhook-secret.previous`);
    const cleaned = Store.restore({
      ...rotatedStore(retiredAt).toSnapshot(),
      paymentAccount: clearPreviousWebhookSecret(account),
    });

    const parser = await parsers.forStore(cleaned);
    if (!parser.ok) throw new Error(parser.error);
    expect(parser.value.parse(delivery(RETIRED_SECRET))).toEqual({ ok: false, error: 'invalid-signature' });
    expect(parser.value.parse(delivery(CURRENT_SECRET)).ok).toBe(true);
  });

  it('answers store-not-connected when the current secret is missing or the account is gone', async () => {
    await secrets.put(`${SECRET_REF}/webhook-secret.previous`, RETIRED_SECRET);
    const store = rotatedStore(new Date(CLOCK.now().getTime() - 60_000));
    expect(await parsers.forStore(store)).toEqual({ ok: false, error: 'store-not-connected' });

    const disconnected = Store.restore({ ...store.toSnapshot(), paymentAccount: null });
    expect(await parsers.forStore(disconnected)).toEqual({ ok: false, error: 'store-not-connected' });
  });
});
