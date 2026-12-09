import { describe, expect, it } from 'vitest';
import { InMemoryMerchantApi } from './in-memory-merchant-api';

const start = new Date('2026-12-02T18:00:00Z');
const password = 'frijoles con pan';

const signUp = async (
  api: InMemoryMerchantApi,
  options: { readonly name?: string; readonly email?: string } = {},
) => {
  const signedUp = await api.signUp({
    name: options.name ?? 'Katia',
    email: options.email ?? 'katia@ejemplo.mx',
    password,
  });
  if (!signedUp.ok) throw new Error(signedUp.error);
  return signedUp.value;
};

/** A merchant with one store already charging with its first pey key. */
const connectedStore = async (options: { readonly suspension?: 'key-rejected' } = {}) => {
  const api = new InMemoryMerchantApi({
    now: () => start,
    ...(options.suspension ? { suspension: options.suspension } : {}),
  });
  await signUp(api);

  const created = await api.createStore({ name: 'Abarrotes La Esquina' });
  if (!created.ok) throw new Error(created.error);
  const storeId = created.value.id;

  const connected = await api.connectPaymentAccount(storeId, {
    apiKey: 'pk_live_first',
    webhookSecret: 'whsec_first',
    apiKeyId: 'key-1',
    bankAccountId: '01codi',
  });
  if (!connected.ok) throw new Error(connected.error);
  return { api, storeId };
};

describe('InMemoryMerchantApi session', () => {
  it('opens a session on sign up and sign in, and closes it on sign out', async () => {
    const api = new InMemoryMerchantApi({ now: () => start });

    // No cookie, no session: the fake mirrors the server and rejects merchant calls.
    expect(await api.me()).toMatchObject({ ok: false, error: 'unauthorized', status: 401 });

    const session = await signUp(api);
    expect(await api.me()).toEqual({ ok: true, value: session.merchant, status: 200 });

    expect(await api.signOut()).toEqual({ ok: true, value: { signedOut: true }, status: 200 });
    expect(await api.me()).toMatchObject({ ok: false, error: 'unauthorized' });

    const signedIn = await api.signIn({ email: session.merchant.email, password });
    expect(signedIn.ok && signedIn.value.merchant).toEqual(session.merchant);
    expect(await api.me()).toMatchObject({ ok: true, value: session.merchant });
  });

  it('signs out idempotently, even without a session', async () => {
    const api = new InMemoryMerchantApi();
    expect(await api.signOut()).toMatchObject({ ok: true, value: { signedOut: true } });
    await signUp(api);
    expect(await api.signOut()).toMatchObject({ ok: true, value: { signedOut: true } });
    expect(await api.signOut()).toMatchObject({ ok: true, value: { signedOut: true } });
  });

  it('answers unauthorized to every merchant call without a session', async () => {
    const api = new InMemoryMerchantApi();

    expect(await api.me()).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(await api.listStores()).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(await api.createStore({ name: 'Abarrotes La Esquina' })).toMatchObject({
      ok: false,
      error: 'unauthorized',
    });
    expect(await api.getPaymentAccount('store-1')).toMatchObject({
      ok: false,
      error: 'unauthorized',
    });
    expect(
      await api.connectPaymentAccount('store-1', {
        apiKey: 'pk_live_first',
        webhookSecret: 'whsec_first',
      }),
    ).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(
      await api.rotatePaymentAccount('store-1', {
        apiKey: 'pk_live_second',
        webhookSecret: 'whsec_second',
      }),
    ).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(await api.refreshPaymentAccount('store-1')).toMatchObject({
      ok: false,
      error: 'unauthorized',
    });
    expect(await api.disconnectPaymentAccount('store-1')).toMatchObject({
      ok: false,
      error: 'unauthorized',
    });
    expect(
      await api.getMetrics({
        storeId: 'store-1',
        from: '2026-12-02T06:00:00.000Z',
        to: '2026-12-03T06:00:00.000Z',
      }),
    ).toMatchObject({ ok: false, error: 'unauthorized' });
  });

  it('treats an expired session like the server: no signed-in merchant', async () => {
    const api = new InMemoryMerchantApi({ now: () => start });
    await signUp(api);

    api.expireSessions();

    expect(await api.me()).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(await api.signOut()).toMatchObject({ ok: true });
  });

  it('lets a test force every merchant call to answer 401', async () => {
    const api = new InMemoryMerchantApi();
    await signUp(api);
    api.unauthorized = true;

    expect(await api.me()).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(await api.listStores()).toMatchObject({ ok: false, error: 'unauthorized' });
  });

  it('keeps the tenant boundary when a second merchant signs in on the same fake', async () => {
    const api = new InMemoryMerchantApi({ now: () => start });
    await signUp(api, { name: 'Katia', email: 'katia@ejemplo.mx' });
    const firstStore = await api.createStore({ name: 'Abarrotes La Esquina' });
    if (!firstStore.ok) throw new Error(firstStore.error);

    // Another merchant on the same device: signing in replaces the active session.
    await api.signOut();
    await signUp(api, { name: 'Bruno', email: 'bruno@ejemplo.mx' });
    expect(await api.listStores()).toEqual({
      ok: true,
      value: { stores: [], catalogTemplate: { entryCode: 'demo' } },
      status: 200,
    });
    // The earlier merchant's store is not even a hint: it answers 404, like the API.
    expect(await api.getPaymentAccount(firstStore.value.id)).toMatchObject({
      ok: false,
      error: 'store-not-found',
    });

    const secondStore = await api.createStore({ name: 'Papelería Centro' });
    if (!secondStore.ok) throw new Error(secondStore.error);
    expect(await api.listStores()).toMatchObject({
      ok: true,
      value: { stores: [{ id: secondStore.value.id }] },
    });

    // Signing back in as the first merchant shows only their store.
    await api.signOut();
    const signedIn = await api.signIn({ email: 'katia@ejemplo.mx', password });
    expect(signedIn.ok).toBe(true);
    expect(await api.listStores()).toMatchObject({
      ok: true,
      value: { stores: [{ id: firstStore.value.id }] },
    });
    expect(await api.getPaymentAccount(secondStore.value.id)).toMatchObject({
      ok: false,
      error: 'store-not-found',
    });
  });

  it('applies the scripted failure before the session check', async () => {
    const api = new InMemoryMerchantApi();
    await signUp(api);
    api.fail = 'network-unavailable';

    expect(await api.listStores()).toEqual({
      ok: false,
      error: 'network-unavailable',
      status: 400,
    });
    expect(await api.signOut()).toMatchObject({ ok: false, error: 'network-unavailable' });
    // A failed sign-out leaves the session alone: the server never revoked it.
    api.fail = null;
    expect(await api.me()).toMatchObject({ ok: true, value: expect.any(Object) });
  });
});

describe('InMemoryMerchantApi Google sign-in', () => {
  const googleToken = 'google-id-token-katia';

  it('creates a passwordless merchant on first use and opens the session', async () => {
    const api = new InMemoryMerchantApi({
      now: () => start,
      googleAccounts: {
        [googleToken]: { name: 'Katia López', email: 'Katia@Ejemplo.MX' },
      },
    });

    const signedIn = await api.signInWithGoogle(googleToken);

    expect(signedIn).toMatchObject({
      ok: true,
      value: { merchant: { name: 'Katia López', email: 'katia@ejemplo.mx' } },
    });
    expect(api.googleSignInRequests).toEqual([{ idToken: googleToken, role: 'seller' }]);
    // The fake opened its "cookie": merchant calls now work without another credential.
    expect(await api.me()).toMatchObject({ ok: true, value: { email: 'katia@ejemplo.mx' } });
  });

  it('reuses the identity, so signing in twice never duplicates the merchant', async () => {
    const api = new InMemoryMerchantApi({
      googleAccounts: { [googleToken]: { name: 'Katia López', email: 'katia@ejemplo.mx' } },
    });
    const first = await api.signInWithGoogle(googleToken);
    if (!first.ok) throw new Error(first.error);

    const second = await api.signInWithGoogle(googleToken);

    expect(second).toMatchObject({ ok: true, value: { merchant: { id: first.value.merchant.id } } });
  });

  it('refuses to link a Google identity to an existing password account (#173)', async () => {
    const api = new InMemoryMerchantApi({
      googleAccounts: { [googleToken]: { name: 'Katia desde Google', email: 'KATIA@ejemplo.mx' } },
    });
    const created = await signUp(api, { name: 'Katia López', email: 'katia@ejemplo.mx' });

    const signedInWithGoogle = await api.signInWithGoogle(googleToken);

    // Like the API: an account with a password must prove it before an identity is attached.
    expect(signedInWithGoogle).toEqual({
      ok: false,
      error: 'account-requires-password',
      status: 409,
    });
    // The password account is untouched and still signs in with its password.
    expect(await api.signIn({ email: 'katia@ejemplo.mx', password })).toMatchObject({
      ok: true,
      value: { merchant: { id: created.merchant.id } },
    });
  });

  it('never lets a Google-created merchant sign in with a password', async () => {
    const api = new InMemoryMerchantApi({
      googleAccounts: { [googleToken]: { name: 'Katia', email: 'katia@ejemplo.mx' } },
    });
    await api.signInWithGoogle(googleToken);

    expect(await api.signIn({ email: 'katia@ejemplo.mx', password })).toMatchObject({
      ok: false,
      error: 'invalid-credentials',
      status: 401,
    });
  });

  it('rejects an unscripted token like a forged one, without a session', async () => {
    const api = new InMemoryMerchantApi();

    expect(await api.signInWithGoogle('forged-token')).toEqual({
      ok: false,
      error: 'invalid-credentials',
      status: 401,
    });
    expect(await api.me()).toMatchObject({ ok: false, error: 'unauthorized' });
  });

  it('scripts an unreachable identity provider and leaves the password path intact', async () => {
    const api = new InMemoryMerchantApi({
      googleAccounts: { [googleToken]: { name: 'Katia', email: 'katia@ejemplo.mx' } },
    });
    api.googleUnavailable = true;

    expect(await api.signInWithGoogle(googleToken)).toEqual({
      ok: false,
      error: 'identity-provider-unavailable',
      status: 503,
    });

    await signUp(api);
    expect(await api.signIn({ email: 'katia@ejemplo.mx', password })).toMatchObject({ ok: true });
  });

  it('scripts a Google account after construction', async () => {
    const api = new InMemoryMerchantApi();
    api.scriptGoogleAccount(googleToken, { name: 'Katia', email: 'katia@ejemplo.mx' });

    expect(await api.signInWithGoogle(googleToken)).toMatchObject({ ok: true });
  });
});

describe('InMemoryMerchantApi rotation', () => {
  it('stores the new key and reports when the retired webhook secret stops', async () => {
    const { api, storeId } = await connectedStore();

    const result = await api.rotatePaymentAccount(storeId, {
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
    expect(await api.getPaymentAccount(storeId)).toMatchObject({
      ok: true,
      value: { webhookSecretRotatedAt: '2026-12-02T18:00:00.000Z' },
    });
  });

  it('keeps the payment mode and CoDi status the server had already decided', async () => {
    const api = new InMemoryMerchantApi({ now: () => start, codiStatus: 'ACTIVE' });
    await signUp(api);
    const created = await api.createStore({ name: 'Abarrotes La Esquina' });
    if (!created.ok) throw new Error(created.error);
    await api.connectPaymentAccount(created.value.id, {
      apiKey: 'pk_live_first',
      webhookSecret: 'whsec_first',
    });

    const result = await api.rotatePaymentAccount(created.value.id, {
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
    const { api, storeId } = await connectedStore({ suspension: 'key-rejected' });
    expect(await api.getPaymentAccount(storeId)).toMatchObject({
      ok: true,
      value: { suspendedAt: '2026-12-02T18:00:00.000Z', suspensionReason: 'key-rejected' },
    });

    const result = await api.rotatePaymentAccount(storeId, {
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
    await signUp(api);
    const created = await api.createStore({ name: 'Abarrotes La Esquina' });
    if (!created.ok) throw new Error(created.error);

    expect(
      await api.rotatePaymentAccount(created.value.id, {
        apiKey: 'pk_live_second',
        webhookSecret: 'whsec_second',
      }),
    ).toMatchObject({ ok: false, error: 'store-not-connected', status: 409 });
  });

  it('rejects a rotation with a key or secret shorter than 8 characters', async () => {
    const { api, storeId } = await connectedStore();

    expect(
      await api.rotatePaymentAccount(storeId, {
        apiKey: 'pk',
        webhookSecret: 'whsec_second',
      }),
    ).toMatchObject({ ok: false, error: 'validation-failed' });
  });
});
