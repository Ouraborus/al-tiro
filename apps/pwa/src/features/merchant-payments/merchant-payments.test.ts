import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { signInTestMerchant, testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { InMemoryMerchantApi } from '../../services/api/in-memory-merchant-api';
import { defineElements } from '../../ui';
import {
  accountPhase,
  connectError,
  fieldsProblem,
  formatOverlapDeadline,
  rotateError,
} from './merchant-payments-state';
import { PaymentsService } from './merchant-payments.service';
import { MerchantPaymentsView } from './merchant-payments-view';

defineElements();
if (!customElements.get('at-merchant-payments')) {
  customElements.define('at-merchant-payments', MerchantPaymentsView);
}

const copy = esMX.merchantPayments;

const ACCOUNT = {
  connected: true,
  codiStatus: 'PENDING' as const,
  apiKeyId: 'key-1',
  bankAccountId: null,
  webhookUrl: 'https://api.altiro.mx/v1/webhooks/payments',
  paymentMode: 'demo' as const,
  livePaymentsAllowed: true,
  suspendedAt: null,
  suspensionReason: null,
  webhookSecretRotatedAt: null,
  previousWebhookSecretExpiresAt: null,
};

/** The fake rotates at this instant so the deadline the screen shows is deterministic. */
const ROTATED_AT = new Date('2026-12-02T18:00:00.000Z');
const DEADLINE = new Date(ROTATED_AT.getTime() + 24 * 60 * 60 * 1000).toISOString();

/**
 * Runs the test with the device clock at `ROTATED_AT` (moving forward in real time), not only the
 * fake API's. The merchant session the PWA keeps expires against the device clock, so a fixed API
 * clock alone made these tests fail once the real date passed the session's expiry.
 */
const atRotationTime = (): void => {
  vi.useFakeTimers({ toFake: ['Date'], now: ROTATED_AT, shouldAdvanceTime: true });
  onTestFinished(() => {
    vi.useRealTimers();
  });
};

const setupServices = (merchantApi: InMemoryMerchantApi) =>
  testServices(true, 'granted', null, { merchantApi });

const createStore = async (
  merchantApi: InMemoryMerchantApi,
  services: ReturnType<typeof setupServices>['services'],
) => {
  const created = await merchantApi.createStore({ name: 'Abarrotes La Esquina' });
  if (!created.ok) throw new Error(`Could not create the test store: ${created.error}`);
  services.merchantStoreRecord.save(created.value);
  return created.value;
};

const mount = async (
  options: {
    readonly merchantApi?: InMemoryMerchantApi;
    readonly storeId?: string;
    readonly signedIn?: boolean;
    readonly beforeMount?: (merchantApi: InMemoryMerchantApi) => void;
  } = {},
) => {
  const merchantApi = options.merchantApi ?? new InMemoryMerchantApi();
  const setup = setupServices(merchantApi);
  let storeId = options.storeId ?? 'store-1';
  if (options.signedIn !== false) {
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    if (options.storeId === undefined) storeId = store.id;
  }
  options.beforeMount?.(merchantApi);

  const view = document.createElement('at-merchant-payments') as MerchantPaymentsView;
  const navigate = vi.fn(() => Promise.resolve());
  const context: ViewContext = {
    params: { storeId },
    query: new URLSearchParams(),
    strings: esMX,
    services: setup.services,
    navigate,
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, merchantApi, navigate, storeId, ...setup };
};

const fill = (view: HTMLElement, values: Readonly<Record<string, string>>): void => {
  for (const [name, value] of Object.entries(values)) {
    const input = view.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    if (!input) throw new Error(`Missing field ${name}`);
    input.value = value;
  }
};

const fillCredentials = (view: HTMLElement): void => {
  fill(view, {
    apiKey: 'pk_live_123456',
    webhookSecret: 'whsec_123456',
    apiKeyId: 'key-1',
  });
};

const submit = (view: HTMLElement): void => {
  view.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
};

const useClipboard = () => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(window.navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
  return writeText;
};

describe('merchant payments state', () => {
  it('turns the payment account into the state the merchant must understand', () => {
    expect(accountPhase({ ...ACCOUNT, storeId: 'store-1', connected: false })).toBe('demo');
    expect(accountPhase({ ...ACCOUNT, storeId: 'store-1' })).toBe('pending');
    expect(accountPhase({ ...ACCOUNT, storeId: 'store-1', codiStatus: 'PROCESSING' })).toBe('processing');
    expect(accountPhase({ ...ACCOUNT, storeId: 'store-1', codiStatus: 'ERROR' })).toBe('error');
    expect(accountPhase({ ...ACCOUNT, storeId: 'store-1', codiStatus: 'ACTIVE', paymentMode: 'live' })).toBe(
      'live',
    );
    expect(accountPhase({ ...ACCOUNT, storeId: 'store-1', codiStatus: null, paymentMode: 'live' })).toBe(
      'live',
    );
  });

  it('says a connected store outside the live-payments allowlist stays simulated (#31)', () => {
    const outside = { ...ACCOUNT, storeId: 'store-1', livePaymentsAllowed: false };
    expect(accountPhase({ ...outside, codiStatus: 'ACTIVE' })).toBe('restricted');
    expect(accountPhase(outside)).toBe('restricted');
    // Problems the merchant must fix still come first; an unconnected store is plain demo.
    expect(accountPhase({ ...outside, codiStatus: 'ERROR' })).toBe('error');
    expect(accountPhase({ ...outside, connected: false })).toBe('demo');
  });

  it('reports a suspended account as suspended, above every other state', () => {
    for (const suspensionReason of ['key-rejected', 'account-error', 'merchant'] as const) {
      const suspended = accountPhase({
        ...ACCOUNT,
        storeId: 'store-1',
        suspendedAt: '2026-12-02T13:00:00.000Z',
        suspensionReason,
      });
      expect(suspended).toBe('suspended');
    }
    // Even a store the server still calls `live` is suspended until the cause is fixed.
    expect(
      accountPhase({
        ...ACCOUNT,
        storeId: 'store-1',
        paymentMode: 'live',
        codiStatus: 'ACTIVE',
        suspendedAt: '2026-12-02T13:00:00.000Z',
        suspensionReason: 'account-error',
      }),
    ).toBe('suspended');
  });

  it('checks the two secrets before spending a request', () => {
    expect(
      fieldsProblem({ apiKey: 'pk_live', webhookSecret: 'whsec_123456', apiKeyId: '', bankAccountId: '' }),
    ).toBe('apiKey');
    expect(
      fieldsProblem({ apiKey: 'pk_live_123456', webhookSecret: 'whsec_1', apiKeyId: '', bankAccountId: '' }),
    ).toBe('webhookSecret');
    expect(
      fieldsProblem({
        apiKey: 'pk_live_123456',
        webhookSecret: 'whsec_123456',
        apiKeyId: '',
        bankAccountId: '',
      }),
    ).toBeNull();
  });

  it('maps API failures to the message on screen', () => {
    expect(connectError('payment-rejected')).toBe('rejected');
    expect(connectError('payment-provider-unavailable')).toBe('provider');
    expect(rotateError('store-not-connected')).toBe('notConnected');
    expect(rotateError('network-unavailable')).toBe('offline');
  });

  it('formats the retired-secret deadline in es-MX, in Mexico City time', () => {
    // 2026-12-03T18:00Z is 12:00 p.m. in America/Mexico_City (UTC−6), whatever the device clock.
    expect(formatOverlapDeadline('2026-12-03T18:00:00.000Z')).toBe('3 de diciembre de 2026 a las 12:00 p.m.');
  });
});

describe('merchant payments service', () => {
  it('reads an unconnected store and keeps the webhook URL to paste into pey', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    const service = new PaymentsService(setup.services);

    const result = await service.load(store.id);

    expect(result.ok && result.account.connected).toBe(false);
    expect(result.ok && result.account.webhookUrl).toContain('/v1/webhooks/payments');
    expect(result.ok && result.account.paymentMode).toBe('demo');
  });

  it('sends the credentials once and returns only the connection state', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    const service = new PaymentsService(setup.services);

    const result = await service.connect(store.id, {
      apiKey: 'pk_live_123456',
      webhookSecret: 'whsec_123456',
      apiKeyId: '',
      bankAccountId: '',
    });

    expect(result.ok && result.account.connected).toBe(true);
    expect(merchantApi.connectRequests).toEqual([
      { apiKey: 'pk_live_123456', webhookSecret: 'whsec_123456' },
    ]);
    expect(JSON.stringify(result)).not.toContain('pk_live');
  });

  it('disconnects the account and returns the empty connect state', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    const service = new PaymentsService(setup.services);
    await service.connect(store.id, {
      apiKey: 'pk_live_123456',
      webhookSecret: 'whsec_123456',
      apiKeyId: '',
      bankAccountId: '',
    });

    const result = await service.disconnect(store.id);

    expect(result.ok && result.account.connected).toBe(false);
    expect(result.ok && result.account.paymentMode).toBe('demo');
    expect(merchantApi.disconnectRequests).toEqual([store.id]);
  });

  it('rotates the keys of a connected store and returns the overlap deadline', async () => {
    atRotationTime();
    const merchantApi = new InMemoryMerchantApi({ now: () => ROTATED_AT });
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    const service = new PaymentsService(setup.services);
    await service.connect(store.id, {
      apiKey: 'pk_live_123456',
      webhookSecret: 'whsec_123456',
      apiKeyId: '',
      bankAccountId: '',
    });

    const result = await service.rotate(store.id, {
      apiKey: 'pk_live_rotated_1',
      webhookSecret: 'whsec_rotated_1',
      apiKeyId: 'key-2',
      bankAccountId: '01codi',
    });

    expect(result.ok && result.account.webhookSecretRotatedAt).toBe(ROTATED_AT.toISOString());
    expect(result.ok && result.account.previousWebhookSecretExpiresAt).toBe(DEADLINE);
    expect(merchantApi.rotateRequests).toEqual([
      {
        apiKey: 'pk_live_rotated_1',
        webhookSecret: 'whsec_rotated_1',
        apiKeyId: 'key-2',
        bankAccountId: '01codi',
      },
    ]);
    // The response carries the state, never the credentials.
    expect(JSON.stringify(result)).not.toContain('pk_live_rotated_1');
    expect(JSON.stringify(result)).not.toContain('whsec_rotated_1');
  });

  it('checks both secrets before spending a rotation request', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    const service = new PaymentsService(setup.services);

    expect(
      await service.rotate(store.id, {
        apiKey: 'pk_live',
        webhookSecret: 'whsec_123456',
        apiKeyId: '',
        bankAccountId: '',
      }),
    ).toEqual({ ok: false, error: 'apiKey' });
    expect(
      await service.rotate(store.id, {
        apiKey: 'pk_live_123456',
        webhookSecret: 'whsec',
        apiKeyId: '',
        bankAccountId: '',
      }),
    ).toEqual({ ok: false, error: 'webhookSecret' });
    expect(merchantApi.rotateRequests).toEqual([]);
  });

  it('maps a failed rotation and asks for a new session when it was rejected', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    const service = new PaymentsService(setup.services);
    await service.connect(store.id, {
      apiKey: 'pk_live_123456',
      webhookSecret: 'whsec_123456',
      apiKeyId: '',
      bankAccountId: '',
    });

    merchantApi.fail = 'network-unavailable';
    expect(
      await service.rotate(store.id, {
        apiKey: 'pk_live_rotated_1',
        webhookSecret: 'whsec_rotated_1',
        apiKeyId: '',
        bankAccountId: '',
      }),
    ).toEqual({ ok: false, error: 'offline' });

    merchantApi.fail = null;
    merchantApi.unauthorized = true;
    expect(
      await service.rotate(store.id, {
        apiKey: 'pk_live_rotated_1',
        webhookSecret: 'whsec_rotated_1',
        apiKeyId: '',
        bankAccountId: '',
      }),
    ).toEqual({ ok: false, error: 'session' });
    expect(setup.services.merchantSession.load()).toBeNull();
  });

  it('asks the merchant to sign in again when the session is rejected', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    const service = new PaymentsService(setup.services);
    merchantApi.unauthorized = true;

    expect(await service.load(store.id)).toEqual({ ok: false, error: 'session' });
    expect(setup.services.merchantSession.load()).toBeNull();
  });
});

describe('merchant payments screen', () => {
  it('shows the exact webhook URL and the one-time credential form before connecting', async () => {
    const { view } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());

    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
    expect(view.querySelector('.merchant-payments__url')?.textContent).toBe(ACCOUNT.webhookUrl);
    expect(view.querySelector('.merchant-payments__copy')?.textContent).toBe(copy.webhook.copy);
    expect(view.querySelector('label[for="merchant-payments-api-key"]')?.textContent).toBe(
      copy.fields.apiKey,
    );
    expect(view.querySelector('label[for="merchant-payments-webhook-secret"]')?.textContent).toBe(
      copy.fields.webhookSecret,
    );
    expect(view.textContent).toContain(copy.activation.heading);
    expect(view.querySelector('.merchant-payments__submit')?.textContent).toBe(copy.submit);
  });

  it('moves focus to the screen heading once the account is read (#255)', async () => {
    const { view } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());

    // The form replaced the loading paint: focus follows the new heading, not the body.
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
  });

  it('lands on the screen heading when a reload finds the store already connected (#255)', async () => {
    const { view } = await mount({
      beforeMount: (merchantApi) => {
        void merchantApi.connectPaymentAccount('store-1', {
          apiKey: 'pk_live_123456',
          webhookSecret: 'whsec_123456',
          apiKeyId: 'key-1',
          bankAccountId: '',
        });
      },
    });
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__status-title')).not.toBeNull());

    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
  });

  it('copies the webhook URL and confirms it in a live region', async () => {
    const writeText = useClipboard();
    const { view } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());

    view.querySelector<HTMLButtonElement>('.merchant-payments__copy')?.click();

    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(ACCOUNT.webhookUrl));
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__copy-feedback')?.textContent).toBe(copy.webhook.copied),
    );
  });

  it('stores the credentials and follows the pending CoDi activation without showing them again', async () => {
    const { view, store } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);

    submit(view);

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
        copy.states.pending.heading,
      ),
    );
    expect(view.querySelector('.at-badge')?.textContent).toBe(copy.states.pending.badge);
    expect(view.textContent).toContain(copy.saved);
    expect(view.querySelector('.merchant-payments__refresh')?.textContent).toBe(copy.refresh);
    // Never rendered again, never written to the device.
    expect(view.querySelector('input[name="apiKey"]')).toBeNull();
    expect(view.textContent).not.toContain('pk_live_123456');
    expect(JSON.stringify(store.read('merchant-session'))).not.toContain('pk_live');
    expect(JSON.stringify(store.read('merchant-store'))).not.toContain('pk_live');
    expect(document.activeElement).toBe(view.querySelector('.merchant-payments__status-title'));
  });

  // HACKATHON(#31): remove after Hackatón México 2026
  it('says it is a hackathon demo before the merchant pastes anything, and keeps nothing', async () => {
    const merchantApi = new InMemoryMerchantApi({ livePaymentsAllowed: false });
    const signals: unknown[] = [];
    const { view, services } = await mount({ merchantApi });
    services.bus.on('demo-mode', (signal) => signals.push(signal));
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());

    // Before anything is typed: the demo, no promise of an activation, no "save my keys".
    expect(view.querySelector('.merchant-payments__hackathon')?.textContent).toBe(
      `${copy.hackathon.heading}${copy.hackathon.body}`,
    );
    expect(view.textContent).not.toContain(copy.activation.heading);
    expect(view.querySelector('.merchant-payments__submit')?.textContent).toBe(copy.hackathon.submit);
    // The per-store webhook URL is still shown, as in the real flow.
    expect(view.querySelector('.merchant-payments__url')?.textContent).toBe(ACCOUNT.webhookUrl);

    fillCredentials(view);
    submit(view);

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
        copy.states.restricted.heading,
      ),
    );
    expect(view.querySelector('.at-badge')?.textContent).toBe(copy.states.restricted.badge);
    expect(view.textContent).toContain(copy.states.restricted.body);
    expect(view.textContent).toContain(copy.hackathon.saved);
    expect(view.textContent).not.toContain(copy.saved);
    // Nothing to celebrate and no activation to wait for.
    expect(view.querySelector('.merchant-payments__celebrate')).toBeNull();
    expect(view.querySelector('.merchant-payments__activation')).toBeNull();
    // The shell's notice hears it from the API's answer, on every state that carries the account.
    expect(signals).toContainEqual({ audience: 'merchant', simulated: true });

    // A rotation explains the demo instead of the 24 h overlap, and confirms without a deadline.
    view.querySelector<HTMLButtonElement>('.merchant-payments__rotate-action')?.click();
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__rotate')).not.toBeNull());
    expect(view.querySelector('.merchant-payments__rotate')?.textContent).toContain(copy.hackathon.body);
    expect(view.querySelector('.merchant-payments__rotate-points')).toBeNull();
    fillCredentials(view);
    submit(view);
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__rotated')?.textContent).toBe(copy.hackathon.rotated),
    );
    expect(view.querySelector('.merchant-payments__overlap')).toBeNull();

    view.querySelector<HTMLButtonElement>('.merchant-payments__refresh')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__checked')?.textContent).toBe(copy.hackathon.checked),
    );
  });

  it('reports a store that may use its own account as not simulated', async () => {
    const { view, services } = await mount();
    const signals: unknown[] = [];
    services.bus.on('demo-mode', (signal) => signals.push(signal));
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);
    submit(view);
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__status-title')).not.toBeNull());
    expect(signals).toContainEqual({ audience: 'merchant', simulated: false });
    expect(signals).not.toContainEqual({ audience: 'merchant', simulated: true });
  });

  it('offers the store entry once the account is live', async () => {
    const { view } = await mount({ merchantApi: new InMemoryMerchantApi({ codiStatus: 'ACTIVE' }) });
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);

    submit(view);

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
        copy.states.live.heading,
      ),
    );
    expect(view.querySelector('.merchant-payments__celebrate')).not.toBeNull();
    expect(view.querySelector<HTMLAnchorElement>('a.at-button--primary')?.getAttribute('href')).toBe(
      PATHS.merchantEntry('store-1'),
    );
    expect(view.querySelector('.merchant-payments__refresh')).toBeNull();
  });

  it('goes live when pey activates the account and the merchant reviews again', async () => {
    const { view } = await mount({ merchantApi: new InMemoryMerchantApi({ refreshTo: 'live' }) });
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);
    submit(view);
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
        copy.states.pending.heading,
      ),
    );

    view.querySelector<HTMLButtonElement>('.merchant-payments__refresh')?.click();

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
        copy.states.live.heading,
      ),
    );
    expect(document.activeElement).toBe(view.querySelector('.merchant-payments__status-title'));
  });

  it('says it reviewed the account when it is still waiting', async () => {
    const { view } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);
    submit(view);
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__refresh')).not.toBeNull());

    view.querySelector<HTMLButtonElement>('.merchant-payments__refresh')?.click();

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__checked')?.textContent).toBe(copy.checked),
    );
    expect(document.activeElement).toBe(view.querySelector('.merchant-payments__checked'));
    expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
      copy.states.pending.heading,
    );
  });

  it('keeps the last known state when a refresh fails', async () => {
    const { view, merchantApi } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);
    submit(view);
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__refresh')).not.toBeNull());

    merchantApi.fail = 'payment-provider-unavailable';
    view.querySelector<HTMLButtonElement>('.merchant-payments__refresh')?.click();

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__error')?.textContent).toBe(copy.errors.provider),
    );
    expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
      copy.states.pending.heading,
    );
  });

  it('keeps the form and what was typed when pey rejects the credentials', async () => {
    const { view, merchantApi } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);
    merchantApi.fail = 'payment-rejected';

    submit(view);

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__error')?.textContent).toBe(copy.errors.rejected),
    );
    expect(view.querySelector<HTMLInputElement>('input[name="apiKey"]')?.value).toBe('pk_live_123456');
  });

  it('asks for the API key before sending an incomplete form', async () => {
    const { view, merchantApi } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());

    submit(view);

    expect(view.querySelector('.merchant-payments__error')?.textContent).toBe(copy.errors.apiKey);
    expect(document.activeElement).toBe(view.querySelector('input[name="apiKey"]'));
    expect(merchantApi.connectRequests).toEqual([]);
  });

  it('offers a retry when the payment account could not be read', async () => {
    const { view, merchantApi } = await mount({
      beforeMount: (api) => {
        api.fail = 'network-unavailable';
      },
    });

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__empty .at-error__body')?.textContent).toBe(
        copy.errors.offline,
      ),
    );

    merchantApi.fail = null;
    [...view.querySelectorAll<HTMLButtonElement>('at-error-state button')]
      .find((button) => button.textContent === copy.refresh)
      ?.click();

    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
  });

  it('says the store is not in the merchant account', async () => {
    const { view } = await mount({ storeId: 'store-404' });

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__empty .at-error__body')?.textContent).toBe(
        copy.errors.storeNotFound,
      ),
    );
    // No retry for a store that is not in the account: only the way back.
    expect(
      [...view.querySelectorAll('at-error-state button')].some(
        (button) => button.textContent === copy.refresh,
      ),
    ).toBe(false);
    expect(view.querySelector<HTMLAnchorElement>('at-error-state a')?.getAttribute('href')).toBe(
      PATHS.merchantOnboarding,
    );
  });

  it('treats a missing webhook URL as an error instead of showing a blank step', async () => {
    const { view } = await mount({
      merchantApi: new InMemoryMerchantApi({ webhookUrl: null }),
    });

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__empty .at-error__body')?.textContent).toBe(
        copy.errors.webhook,
      ),
    );
  });

  it('sends the merchant back to sign in when the session is rejected', async () => {
    const { view, merchantApi, navigate, services } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    merchantApi.unauthorized = true;
    fillCredentials(view);

    submit(view);

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(`${PATHS.merchantAuth}?motivo=sesion`, {
        replace: true,
      }),
    );
    expect(services.merchantSession.load()).toBeNull();
  });

  it('shows the suspended state with its reason and the review, edit and disconnect actions', async () => {
    const merchantApi = new InMemoryMerchantApi({ suspension: 'key-rejected' });
    const { view } = await mount({ merchantApi });
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);
    submit(view);

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
        copy.states.suspended.heading,
      ),
    );
    expect(view.querySelector('.at-badge')?.textContent).toBe(copy.states.suspended.badge);
    // The server's reason decides the explanation: a rejected key is fixed with a new key.
    expect(view.querySelector('.merchant-payments__reason')?.textContent).toBe(
      copy.suspensionReasons['key-rejected'],
    );
    expect(view.querySelector('.merchant-payments__refresh')?.textContent).toBe(copy.refresh);
    expect(view.querySelector('.merchant-payments__rotate-action')?.textContent).toBe(copy.rotate.action);
    expect(view.querySelector('.merchant-payments__disconnect')?.textContent).toBe(copy.disconnect);
    // Nothing to celebrate: the store cannot charge.
    expect(view.querySelector('.merchant-payments__celebrate')).toBeNull();
  });

  it('asks for confirmation before disconnecting and returns to the connect form', async () => {
    const { view, merchantApi, storeId } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);
    submit(view);
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__disconnect')).not.toBeNull());

    view.querySelector<HTMLButtonElement>('.merchant-payments__disconnect')?.click();
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__confirm')).not.toBeNull());
    expect(view.querySelector('.merchant-payments__confirm')?.textContent).toContain(
      copy.disconnectConfirm.heading,
    );

    // Cancelling keeps the credentials and the state.
    view.querySelector<HTMLButtonElement>('.merchant-payments__cancel-disconnect')?.click();
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__confirm')).toBeNull());
    expect(merchantApi.disconnectRequests).toEqual([]);

    view.querySelector<HTMLButtonElement>('.merchant-payments__disconnect')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__confirm-disconnect')).not.toBeNull(),
    );
    view.querySelector<HTMLButtonElement>('.merchant-payments__confirm-disconnect')?.click();

    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    expect(merchantApi.disconnectRequests).toEqual([storeId]);
    expect(view.querySelector('.merchant-payments__disconnect')).toBeNull();
    expect(view.querySelector('.merchant-payments__url')?.textContent).toBe(ACCOUNT.webhookUrl);
    expect(document.activeElement).toBe(view.querySelector('input[name="apiKey"]'));
  });

  it('keeps the account on screen when the disconnect fails', async () => {
    const { view, merchantApi } = await mount();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    fillCredentials(view);
    submit(view);
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__disconnect')).not.toBeNull());

    merchantApi.fail = 'network-unavailable';
    view.querySelector<HTMLButtonElement>('.merchant-payments__disconnect')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__confirm-disconnect')).not.toBeNull(),
    );
    view.querySelector<HTMLButtonElement>('.merchant-payments__confirm-disconnect')?.click();

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__error')?.textContent).toBe(copy.errors.offline),
    );
    // Still connected: nothing was deleted, so the merchant can retry.
    expect(view.querySelector('.merchant-payments__disconnect')).not.toBeNull();
    expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
      copy.states.pending.heading,
    );
  });

  it('needs a session before showing anything about a store', () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    const view = document.createElement('at-merchant-payments') as MerchantPaymentsView;
    const navigate = vi.fn(() => Promise.resolve());
    view.context = {
      params: { storeId: 'store-1' },
      query: new URLSearchParams(),
      strings: esMX,
      services: setup.services,
      navigate,
    };
    document.body.replaceChildren(view);

    expect(navigate).toHaveBeenCalledWith(`${PATHS.merchantAuth}?motivo=sesion`, {
      replace: true,
    });
  });
});

describe('merchant payments rotation screen', () => {
  /** Connects a store through the screen and leaves it on the connected status. */
  const mountConnected = async (
    options: {
      readonly now?: () => Date;
      readonly suspension?: 'key-rejected';
    } = {},
  ) => {
    const merchantApi = new InMemoryMerchantApi({
      ...(options.now ? { now: options.now } : {}),
      ...(options.suspension ? { suspension: options.suspension } : {}),
    });
    const mounted = await mount({ merchantApi });
    await vi.waitFor(() => expect(mounted.view.querySelector('form')).not.toBeNull());
    fill(mounted.view, {
      apiKey: 'pk_live_123456',
      webhookSecret: 'whsec_123456',
      apiKeyId: 'key-1',
      bankAccountId: '01codi',
    });
    submit(mounted.view);
    await vi.waitFor(() => expect(mounted.view.querySelector('.merchant-payments__status')).not.toBeNull());
    return mounted;
  };

  const openRotation = async (view: HTMLElement): Promise<void> => {
    view.querySelector<HTMLButtonElement>('.merchant-payments__rotate-action')?.click();
    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__rotate-heading')).not.toBeNull());
  };

  it('explains the overlap window before asking for the new keys', async () => {
    const { view } = await mountConnected();

    await openRotation(view);

    expect(view.querySelector('.merchant-payments__rotate-heading')?.textContent).toBe(copy.rotate.heading);
    // The two facts that matter: charges switch now, deliveries keep verifying for 24 h.
    expect(view.querySelector('.merchant-payments__rotate-points')?.textContent).toContain(
      'Los cobros usan tu llave nueva desde el momento en que la guardamos.',
    );
    expect(view.querySelector('.merchant-payments__rotate-points')?.textContent).toContain(
      'durante 24 horas',
    );
    expect(view.querySelector('.merchant-payments__note')?.textContent).toBe(copy.rotate.notice);
    expect(view.querySelector('.merchant-payments__submit')?.textContent).toBe(copy.rotate.submit);
    expect(view.querySelector('.merchant-payments__rotate-cancel')?.textContent).toBe(copy.rotate.cancel);
    // The IDs on file are not secrets: they are kept, prefilled, and can be changed.
    expect(view.querySelector<HTMLInputElement>('input[name="apiKeyId"]')?.value).toBe('key-1');
    expect(view.querySelector<HTMLInputElement>('input[name="bankAccountId"]')?.value).toBe('01codi');
    // The webhook URL did not change and is not part of this step.
    expect(view.querySelector('.merchant-payments__url')).toBeNull();
    expect(document.activeElement).toBe(view.querySelector('.merchant-payments__rotate-heading'));
  });

  it('rotates the keys and shows the exact deadline of the retired webhook secret', async () => {
    atRotationTime();
    const { view, merchantApi } = await mountConnected({ now: () => ROTATED_AT });
    await openRotation(view);
    fill(view, {
      apiKey: 'pk_live_rotated_1',
      webhookSecret: 'whsec_rotated_1',
      apiKeyId: 'key-2',
    });

    submit(view);

    const expected = copy.rotate.success(formatOverlapDeadline(DEADLINE));
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__rotated')?.textContent).toBe(expected),
    );
    expect(view.textContent).toContain('3 de diciembre de 2026 a las 12:00 p.m.');
    // The secrets are gone from the DOM and the merchant is still on the connected screen.
    expect(view.querySelector('input[name="apiKey"]')).toBeNull();
    expect(view.textContent).not.toContain('pk_live_rotated_1');
    expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
      copy.states.pending.heading,
    );
    expect(merchantApi.rotateRequests).toHaveLength(1);
    expect(document.activeElement).toBe(view.querySelector('.merchant-payments__rotated'));

    // The deadline stays visible after the one-shot note is gone.
    view.querySelector<HTMLButtonElement>('.merchant-payments__refresh')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__overlap')?.textContent).toBe(
        copy.rotate.overlap(formatOverlapDeadline(DEADLINE)),
      ),
    );
    expect(view.querySelector('.merchant-payments__rotated')).toBeNull();
  });

  it('keeps the form and says the current key is still in force when the rotation fails', async () => {
    const { view, merchantApi } = await mountConnected();
    await openRotation(view);
    fill(view, { apiKey: 'pk_live_rotated_1', webhookSecret: 'whsec_rotated_1' });
    merchantApi.fail = 'payment-rejected';

    submit(view);

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__error')?.textContent).toBe(copy.errors.rejected),
    );
    expect(view.querySelector('.merchant-payments__rotate-kept')?.textContent).toBe(copy.rotate.kept);
    expect(view.querySelector<HTMLInputElement>('input[name="apiKey"]')?.value).toBe('pk_live_rotated_1');
    expect(merchantApi.rotateRequests).toHaveLength(1);

    // Backing out returns to the connected screen: nothing was rotated.
    view.querySelector<HTMLButtonElement>('.merchant-payments__rotate-cancel')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
        copy.states.pending.heading,
      ),
    );
    expect(view.querySelector('.merchant-payments__rotated')).toBeNull();
  });

  it('asks for the new API key before spending a rotation request', async () => {
    const { view, merchantApi } = await mountConnected();
    await openRotation(view);

    submit(view);

    expect(view.querySelector('.merchant-payments__error')?.textContent).toBe(copy.errors.apiKey);
    expect(document.activeElement).toBe(view.querySelector('input[name="apiKey"]'));
    expect(merchantApi.rotateRequests).toEqual([]);
  });

  it('sends the merchant back to sign in when the session is rejected during a rotation', async () => {
    const { view, merchantApi, navigate, services } = await mountConnected();
    await openRotation(view);
    fill(view, { apiKey: 'pk_live_rotated_1', webhookSecret: 'whsec_rotated_1' });
    merchantApi.unauthorized = true;

    submit(view);

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(`${PATHS.merchantAuth}?motivo=sesion`, {
        replace: true,
      }),
    );
    expect(services.merchantSession.load()).toBeNull();
  });

  it('resumes charging after rotating a key pey had rejected', async () => {
    const { view } = await mountConnected({ suspension: 'key-rejected' });
    expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
      copy.states.suspended.heading,
    );

    await openRotation(view);
    fill(view, { apiKey: 'pk_live_rotated_1', webhookSecret: 'whsec_rotated_1' });
    submit(view);

    await vi.waitFor(() => expect(view.querySelector('.merchant-payments__rotated')).not.toBeNull());
    expect(view.querySelector('.merchant-payments__reason')).toBeNull();
    expect(view.querySelector('.merchant-payments__status-title')?.textContent).toBe(
      copy.states.pending.heading,
    );
  });
});
