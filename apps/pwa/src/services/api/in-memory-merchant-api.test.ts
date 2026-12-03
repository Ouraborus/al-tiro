import { describe, expect, it } from 'vitest';
import { InMemoryMerchantApi } from './in-memory-merchant-api';

const start = new Date('2026-12-02T18:00:00Z');

/** A merchant with one store already charging with its first pey key. */
const connectedStore = async (options: { readonly suspension?: 'key-rejected' } = {}) => {
  const api = new InMemoryMerchantApi({
    now: () => start,
    ...(options.suspension ? { suspension: options.suspension } : {}),
  });
  const signedUp = await api.signUp({
    name: 'Katia',
    email: 'katia@ejemplo.mx',
    password: 'frijoles con pan',
  });
  if (!signedUp.ok) throw new Error(signedUp.error);
  const token = signedUp.value.token;

  const created = await api.createStore(token, { name: 'Abarrotes La Esquina' });
  if (!created.ok) throw new Error(created.error);
  const storeId = created.value.id;

  const connected = await api.connectPaymentAccount(token, storeId, {
    apiKey: 'pk_live_first',
    webhookSecret: 'whsec_first',
    apiKeyId: 'key-1',
    bankAccountId: '01codi',
  });
  if (!connected.ok) throw new Error(connected.error);
  return { api, token, storeId };
};

describe('InMemoryMerchantApi rotation', () => {
  it('stores the new key and reports when the retired webhook secret stops', async () => {
    const { api, token, storeId } = await connectedStore();

    const result = await api.rotatePaymentAccount(token, storeId, {
      apiKey: 'pk_live_second',
      webhookSecret: 'whsec_second',
    });

    // The fake mirrors the server contract: rotated now, previous secret valid for 24 h.
    expect(result).toMatchObject({
      ok: true,
      value: {
        connected: true,
        apiKeyId: 'key-1',
        bankAccountId: '01codi',
        webhookSecretRotatedAt: '2026-12-02T18:00:00.000Z',
        previousWebhookSecretExpiresAt: '2026-12-03T18:00:00.000Z',
      },
    });
    expect(api.rotateRequests).toEqual([{ apiKey: 'pk_live_second', webhookSecret: 'whsec_second' }]);
    // Reading it back returns the same rotated account.
    expect(await api.getPaymentAccount(token, storeId)).toMatchObject({
      ok: true,
      value: { webhookSecretRotatedAt: '2026-12-02T18:00:00.000Z' },
    });
  });

  it('keeps the payment mode and CoDi status the server had already decided', async () => {
    const api = new InMemoryMerchantApi({ now: () => start, codiStatus: 'ACTIVE' });
    const signedUp = await api.signUp({
      name: 'Katia',
      email: 'katia@ejemplo.mx',
      password: 'frijoles con pan',
    });
    if (!signedUp.ok) throw new Error(signedUp.error);
    const token = signedUp.value.token;
    const created = await api.createStore(token, { name: 'Abarrotes La Esquina' });
    if (!created.ok) throw new Error(created.error);
    await api.connectPaymentAccount(token, created.value.id, {
      apiKey: 'pk_live_first',
      webhookSecret: 'whsec_first',
    });

    const result = await api.rotatePaymentAccount(token, created.value.id, {
      apiKey: 'pk_live_second',
      webhookSecret: 'whsec_second',
      apiKeyId: 'key-2',
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        paymentMode: 'live',
        codiStatus: 'ACTIVE',
        apiKeyId: 'key-2',
        suspendedAt: null,
        suspensionReason: null,
      },
    });
  });

  it('resumes charging after rotating a key pey had rejected', async () => {
    const { api, token, storeId } = await connectedStore({ suspension: 'key-rejected' });
    expect(await api.getPaymentAccount(token, storeId)).toMatchObject({
      ok: true,
      value: { suspendedAt: '2026-12-02T18:00:00.000Z', suspensionReason: 'key-rejected' },
    });

    const result = await api.rotatePaymentAccount(token, storeId, {
      apiKey: 'pk_live_second',
      webhookSecret: 'whsec_second',
    });

    expect(result).toMatchObject({
      ok: true,
      value: { suspendedAt: null, suspensionReason: null },
    });
  });

  it('answers like the API for a store that is not connected', async () => {
    const api = new InMemoryMerchantApi({ now: () => start });
    const signedUp = await api.signUp({
      name: 'Katia',
      email: 'katia@ejemplo.mx',
      password: 'frijoles con pan',
    });
    if (!signedUp.ok) throw new Error(signedUp.error);
    const created = await api.createStore(signedUp.value.token, { name: 'Abarrotes La Esquina' });
    if (!created.ok) throw new Error(created.error);

    expect(
      await api.rotatePaymentAccount(signedUp.value.token, created.value.id, {
        apiKey: 'pk_live_second',
        webhookSecret: 'whsec_second',
      }),
    ).toMatchObject({ ok: false, error: 'store-not-connected', status: 409 });
    expect(
      await api.rotatePaymentAccount('unknown-token', created.value.id, {
        apiKey: 'pk_live_second',
        webhookSecret: 'whsec_second',
      }),
    ).toMatchObject({ ok: false, error: 'unauthorized' });
  });

  it('rejects a rotation with a key or secret shorter than 8 characters', async () => {
    const { api, token, storeId } = await connectedStore();

    expect(
      await api.rotatePaymentAccount(token, storeId, {
        apiKey: 'pk',
        webhookSecret: 'whsec_second',
      }),
    ).toMatchObject({ ok: false, error: 'validation-failed' });
  });
});
