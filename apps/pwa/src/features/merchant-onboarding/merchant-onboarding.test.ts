import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { signInTestMerchant, testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { InMemoryMerchantApi } from '../../services/api/in-memory-merchant-api';
import { defineElements } from '../../ui';
import { MerchantOnboardingView } from './merchant-onboarding-view';
import { EMPTY_FORM, nameProblem, storeFromRecord, storeStatus } from './merchant-onboarding-state';
import { OnboardingService } from './merchant-onboarding.service';

defineElements();
if (!customElements.get('at-merchant-onboarding')) {
  customElements.define('at-merchant-onboarding', MerchantOnboardingView);
}

const copy = esMX.merchantOnboarding;

const setupServices = (merchantApi: InMemoryMerchantApi) =>
  testServices(true, 'granted', null, { merchantApi });

const mountView = (services: ReturnType<typeof setupServices>['services']) => {
  const view = document.createElement('at-merchant-onboarding') as MerchantOnboardingView;
  const navigate = vi.fn(() => Promise.resolve());
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services,
    navigate,
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, navigate };
};

/** A storage that already signed a merchant in, the state `/alta` needs to show its form. */
const mount = async (
  options: {
    readonly merchantApi?: InMemoryMerchantApi;
    /** Store names created server-side before mounting, oldest first. */
    readonly storeNames?: readonly string[];
    /** Whether the device keeps the last created store as its offline fast path. */
    readonly saveRecord?: boolean;
    readonly beforeMount?: (merchantApi: InMemoryMerchantApi) => void;
  } = {},
) => {
  const merchantApi = options.merchantApi ?? new InMemoryMerchantApi();
  const setup = setupServices(merchantApi);
  await signInTestMerchant(merchantApi, setup.services);
  for (const name of options.storeNames ?? []) {
    await createStore(merchantApi, setup.services, name, options.saveRecord !== false);
  }
  options.beforeMount?.(merchantApi);
  const { view, navigate } = mountView(setup.services);
  return { view, merchantApi, navigate, ...setup };
};

const createStore = async (
  merchantApi: InMemoryMerchantApi,
  services: ReturnType<typeof setupServices>['services'],
  name = 'Abarrotes La Esquina',
  saveRecord = true,
) => {
  const created = await merchantApi.createStore({ name });
  if (!created.ok) throw new Error(`Could not create the test store: ${created.error}`);
  if (saveRecord) services.merchantStoreRecord.save(created.value);
  return created.value;
};

const submit = (view: HTMLElement, name: string, branch = ''): void => {
  (view.querySelector('#onboarding-name') as HTMLInputElement).value = name;
  (view.querySelector('#onboarding-branch') as HTMLInputElement).value = branch;
  view.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
};

const storeRows = (view: HTMLElement) => [...view.querySelectorAll('.onboarding__store')];

describe('onboarding state', () => {
  it('requires a readable store name', () => {
    expect(nameProblem(' A ')).toBe(true);
    expect(nameProblem('x'.repeat(81))).toBe(true);
    expect(nameProblem('Abarrotes La Esquina')).toBe(false);
  });

  it('folds the payment-account summary into one row status', () => {
    const store = {
      id: 'store-1',
      name: 'Abarrotes La Esquina',
      branch: null,
      entryCode: 'abarrotes-la-esquina',
      paymentMode: 'demo' as const,
      timeZone: 'America/Mexico_City' as const,
      connected: false,
      codiStatus: null,
      suspendedAt: null,
      suspensionReason: null,
      livePaymentsAllowed: true,
    };
    expect(storeStatus(store)).toBe('simulated');
    expect(storeStatus({ ...store, connected: true, codiStatus: 'PENDING' })).toBe('waiting');
    expect(storeStatus({ ...store, connected: true, codiStatus: 'PROCESSING' })).toBe('processing');
    expect(storeStatus({ ...store, connected: true, codiStatus: 'ACTIVE', paymentMode: 'live' })).toBe(
      'active',
    );
    expect(
      storeStatus({
        ...store,
        connected: true,
        codiStatus: 'ERROR',
        suspendedAt: '2026-12-02T18:00:00.000Z',
        suspensionReason: 'account-error',
      }),
    ).toBe('suspended');
    expect(storeStatus({ ...store, connected: true, codiStatus: 'ERROR' })).toBe('attention');
    // Hackathon demo mode (#31): a simulated ACTIVE account is neither waiting nor live.
    expect(storeStatus({ ...store, connected: true, codiStatus: 'ACTIVE', livePaymentsAllowed: false })).toBe(
      'demo',
    );
    expect(storeStatus({ ...store, livePaymentsAllowed: false })).toBe('demo');
  });

  it('turns the device record into the one fallback row the list can draw', () => {
    const row = storeFromRecord({
      id: 'store-1',
      name: 'Abarrotes La Esquina',
      branch: 'Centro',
      entryCode: 'abarrotes-la-esquina',
      paymentMode: 'demo',
      entryPath: '/s/abarrotes-la-esquina',
      copiedProducts: 3,
      livePaymentsAllowed: false,
    });
    expect(row).toEqual({
      id: 'store-1',
      name: 'Abarrotes La Esquina',
      branch: 'Centro',
      entryCode: 'abarrotes-la-esquina',
      paymentMode: 'demo',
      timeZone: 'America/Mexico_City',
      connected: false,
      codiStatus: null,
      suspendedAt: null,
      suspensionReason: null,
      livePaymentsAllowed: false,
    });
  });
});

describe('onboarding service', () => {
  it('refuses to create a store without a merchant session', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const service = new OnboardingService(setupServices(merchantApi).services);

    expect(await service.create('Abarrotes La Esquina', '')).toEqual({
      ok: false,
      error: 'session',
    });
    expect(await service.listStores()).toEqual({ ok: false, error: 'session' });
    expect(merchantApi.requests).toEqual([]);
  });

  it('does not call the API when the name cannot work', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const service = new OnboardingService(setup.services);

    expect(await service.create(' ', '')).toEqual({
      ok: false,
      failure: { kind: 'field', field: 'name' },
    });
    expect(merchantApi.requests).toEqual([]);
  });

  it('lists the stores the API owns, with their payment-account state', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const service = new OnboardingService(setup.services);
    const store = await createStore(merchantApi, setup.services, 'Abarrotes La Esquina', false);
    await merchantApi.connectPaymentAccount(store.id, {
      apiKey: 'pk_test_123456',
      webhookSecret: 'whsec_123456',
    });

    const result = await service.listStores();
    expect(result.ok && result.stores).toEqual([
      {
        id: store.id,
        name: 'Abarrotes La Esquina',
        branch: null,
        entryCode: 'abarrotes-la-esquina',
        paymentMode: 'demo',
        timeZone: 'America/Mexico_City',
        connected: true,
        codiStatus: 'PENDING',
        suspendedAt: null,
        suspensionReason: null,
        livePaymentsAllowed: true,
      },
    ]);
    // The list needs no device record: a merchant on a new phone still sees the store.
    expect(setup.services.merchantStoreRecord.load()).toBeNull();
  });

  it('falls back to the device record only when there is no network', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const service = new OnboardingService(setup.services);
    const store = await createStore(merchantApi, setup.services);
    merchantApi.fail = 'network-unavailable';

    expect(await service.listStores()).toEqual({ ok: false, error: 'offline', record: store });
    setup.services.merchantStoreRecord.clear();
    expect(await service.listStores()).toEqual({ ok: false, error: 'offline', record: null });

    merchantApi.fail = 'internal-error';
    expect(await service.listStores()).toEqual({
      ok: false,
      error: 'unavailable',
      failure: expect.objectContaining({ kind: 'bug', code: 'internal-error' }),
    });
  });

  it('copies the demo catalog so the new store is shoppable', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const service = new OnboardingService(setup.services);

    const result = await service.create(' Abarrotes La Esquina ', ' Centro ');
    expect(result.ok && result.store.entryCode).toBe('abarrotes-la-esquina');
    expect(merchantApi.requests).toEqual([
      { name: 'Abarrotes La Esquina', branch: 'Centro', copyCatalogFrom: 'demo' },
    ]);
    expect(setup.services.merchantStoreRecord.load()?.id).toBe('store-1');
  });

  it('omits copyCatalogFrom when the deployment offers no catalog template', async () => {
    const merchantApi = new InMemoryMerchantApi({ catalogTemplate: null });
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const service = new OnboardingService(setup.services);

    const result = await service.create(' Abarrotes La Esquina ', ' Centro ');

    expect(result.ok && result.store.entryCode).toBe('abarrotes-la-esquina');
    // A production deployment has no template (#296): the store starts with an empty catalog
    // instead of guessing the `demo` entry code and failing (or copying someone else's catalog).
    expect(merchantApi.requests).toEqual([{ name: 'Abarrotes La Esquina', branch: 'Centro' }]);
  });

  it('clears a session the API no longer accepts', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const service = new OnboardingService(setup.services);
    merchantApi.unauthorized = true;

    expect(await service.create('Abarrotes La Esquina', '')).toEqual({
      ok: false,
      error: 'session',
    });
    expect(setup.services.merchantSession.load()).toBeNull();
  });

  it('signs out on the server, then clears the session and the remembered store', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    await createStore(merchantApi, setup.services);
    const signOut = vi.spyOn(merchantApi, 'signOut');
    const service = new OnboardingService(setup.services);

    await service.signOut();

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(setup.services.merchantSession.load()).toBeNull();
    expect(setup.services.merchantStoreRecord.load()).toBeNull();
    // The fake's session is revoked too: the next merchant call has no credential.
    expect(await merchantApi.me()).toMatchObject({ ok: false, error: 'unauthorized' });
  });

  it('forgets the device even when the sign-out request fails', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    await createStore(merchantApi, setup.services);
    const service = new OnboardingService(setup.services);
    merchantApi.fail = 'network-unavailable';

    await expect(service.signOut()).resolves.toBeUndefined();

    expect(setup.services.merchantSession.load()).toBeNull();
    expect(setup.services.merchantStoreRecord.load()).toBeNull();
    // Best-effort: the server session may survive offline, but the device no longer shows it.
    merchantApi.fail = null;
    expect(await merchantApi.me()).toMatchObject({ ok: true });
  });
});

describe('onboarding screen', () => {
  it('sends a merchant without a session to the account screen', () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    const { view, navigate } = mountView(setup.services);

    expect(navigate).toHaveBeenCalledWith(PATHS.merchantAuth, { replace: true });
    expect(view.querySelector('form')).toBeNull();
  });

  it('asks for the store name and says what it gets', async () => {
    const { view } = await mount();

    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
    expect(view.querySelector('label[for="onboarding-name"]')?.textContent).toBe(copy.name);
    expect(view.querySelector('label[for="onboarding-branch"]')?.textContent).toBe(copy.branch);
    expect(view.querySelector('.at-button--primary')?.textContent).toBe(copy.submit);
    expect(view.querySelector('.onboarding__band .at-button--small')?.textContent).toBe(copy.signOut);
  });

  it('offers the MCP page as a quiet optional link, outside the form and reachable by keyboard', async () => {
    const { view } = await mount();
    const notice = view.querySelector<HTMLElement>('.onboarding__mcp');
    const link = view.querySelector<HTMLAnchorElement>('.onboarding__mcp-link');
    const form = view.querySelector('form');

    expect(notice?.querySelector('.onboarding__mcp-text')?.textContent).toBe(copy.mcp.text);
    expect(link?.textContent).toBe(copy.mcp.link);
    expect(link?.getAttribute('href')).toBe(PATHS.mcp);
    // It is below the form and the submit button, never a field or a step of the submit flow.
    expect(form).not.toBeNull();
    expect(form?.contains(link)).toBe(false);
    expect(form?.querySelector('.at-button--primary')?.textContent).toBe(copy.submit);
    expect(form?.parentElement?.lastElementChild).toBe(notice);
    // Static copy: no live region and no role that could compete with the form.
    expect(notice?.getAttribute('role')).toBeNull();
    // The link is focusable by keyboard.
    link?.focus();
    expect(document.activeElement).toBe(link);

    // The line names the audience and makes no claim about hosting, registration or credentials.
    expect(copy.mcp.text).toContain('asistente de IA');
    expect(copy.mcp.text).not.toMatch(/alojad|registra tu tienda|precio|pey|llave/i);
  });

  it('shows a returning merchant the stores from the API on a fresh device', async () => {
    const { view, services } = await mount({
      storeNames: ['Abarrotes La Esquina'],
      saveRecord: false,
    });

    await vi.waitFor(() => expect(storeRows(view)).toHaveLength(1));
    expect(services.merchantStoreRecord.load()).toBeNull();
    expect(view.querySelector('.onboarding__stores-heading')?.textContent).toBe(copy.stores.heading);
    const row = storeRows(view)[0];
    expect(row?.querySelector('.onboarding__store-name')?.textContent).toBe('Abarrotes La Esquina');
    expect(row?.querySelector('.at-badge')?.textContent).toBe(copy.stores.status.simulated);
    const links = [...(row?.querySelectorAll('a') ?? [])];
    expect(links.map((link) => link.textContent)).toEqual([
      copy.stores.connectPayments,
      copy.stores.openEntry,
      copy.stores.metrics,
    ]);
    expect(links[0]?.getAttribute('href')).toBe(PATHS.merchantPayments('store-1'));
    expect(links[1]?.getAttribute('href')).toBe(PATHS.merchantEntry('store-1'));
    expect(links[2]?.getAttribute('href')).toBe(PATHS.merchantMetricsFor('store-1'));
  });

  it('lists every store of the account, oldest first, with its own links', async () => {
    const { view } = await mount({
      storeNames: ['Abarrotes La Esquina', 'Papelería Centro'],
    });

    await vi.waitFor(() => expect(storeRows(view)).toHaveLength(2));
    expect(storeRows(view).map((row) => row.querySelector('.onboarding__store-name')?.textContent)).toEqual([
      'Abarrotes La Esquina',
      'Papelería Centro',
    ]);
    expect(storeRows(view)[1]?.querySelector<HTMLAnchorElement>('a')?.getAttribute('href')).toBe(
      PATHS.merchantPayments('store-2'),
    );
  });

  it('offers to review the payment account of a connected store', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    await merchantApi.connectPaymentAccount(store.id, {
      apiKey: 'pk_test_123456',
      webhookSecret: 'whsec_123456',
    });

    const { view } = mountView(setup.services);
    await vi.waitFor(() => expect(storeRows(view)).toHaveLength(1));
    expect(storeRows(view)[0]?.querySelector('.at-badge')?.textContent).toBe(copy.stores.status.waiting);
    expect(storeRows(view)[0]?.querySelector('a')?.textContent).toBe(copy.stores.reviewPayments);
  });

  it('shows the remembered store with an offline note when there is no network', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    await createStore(merchantApi, setup.services);
    merchantApi.fail = 'network-unavailable';

    const { view } = mountView(setup.services);
    await vi.waitFor(() =>
      expect(view.querySelector('.onboarding__stores-error')?.textContent).toBe(copy.stores.offline),
    );
    expect(storeRows(view)).toHaveLength(1);
    expect(storeRows(view)[0]?.querySelector('.onboarding__store-name')?.textContent).toBe(
      'Abarrotes La Esquina',
    );
    expect(storeRows(view)[0]?.querySelector<HTMLAnchorElement>('a')?.getAttribute('href')).toBe(
      PATHS.merchantPayments('store-1'),
    );
  });

  it('explains the offline failure when not even the device remembers a store', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    merchantApi.fail = 'network-unavailable';

    const { view } = mountView(setup.services);
    await vi.waitFor(() =>
      expect(view.querySelector('at-error-state .at-error__heading')?.textContent).toBe(
        copy.stores.errors.offline.title,
      ),
    );
    expect(storeRows(view)).toHaveLength(0);
    expect(view.querySelector('form')).not.toBeNull();
  });

  it('retries the store list without losing the form', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    await createStore(merchantApi, setup.services, 'Abarrotes La Esquina', false);
    merchantApi.fail = 'network-unavailable';

    const { view } = mountView(setup.services);
    await vi.waitFor(() => expect(view.querySelector('at-error-state')).not.toBeNull());
    (view.querySelector('#onboarding-name') as HTMLInputElement).value = 'Mi tienda';

    merchantApi.fail = null;
    [...view.querySelectorAll<HTMLButtonElement>('at-error-state button')]
      .find((button) => button.textContent === copy.stores.retry)
      ?.click();

    await vi.waitFor(() => expect(storeRows(view)).toHaveLength(1));
    expect((view.querySelector('#onboarding-name') as HTMLInputElement).value).toBe('Mi tienda');
  });

  it('sends the merchant back to sign in when the session expired, saying why', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const store = await createStore(merchantApi, setup.services);
    if (store) merchantApi.unauthorized = true;

    const { view, navigate } = mountView(setup.services);
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(`${PATHS.merchantAuth}?motivo=sesion`, {
        replace: true,
      }),
    );
    expect(setup.services.merchantSession.load()).toBeNull();
    expect(view.querySelector('form')).toBeNull();
  });

  it('shows the entry QR, offers the payment-account step and says payments are simulated', async () => {
    const { view, navigate } = await mount();
    submit(view, 'Abarrotes La Esquina', 'Centro');

    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));
    expect(view.querySelector('.onboarding__qr')).not.toBeNull();
    expect(view.querySelector('.onboarding__code-value')?.textContent).toBe('abarrotes-la-esquina');
    expect(view.querySelector<HTMLAnchorElement>('.onboarding__open')?.getAttribute('href')).toBe(
      PATHS.merchantEntry('store-1'),
    );
    expect(view.querySelector<HTMLAnchorElement>('.onboarding__connect')?.getAttribute('href')).toBe(
      PATHS.merchantPayments('store-1'),
    );
    expect(view.querySelector<HTMLAnchorElement>('.onboarding__metrics')?.getAttribute('href')).toBe(
      PATHS.merchantMetricsFor('store-1'),
    );
    expect(view.textContent).toContain(copy.done.demoNote);
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(navigate).not.toHaveBeenCalled();
  });

  // HACKATHON(#31): remove after Hackatón México 2026
  it('says a new store outside the live-payments list is a hackathon demo, and tells the shell', async () => {
    const { view, services } = await mount({
      merchantApi: new InMemoryMerchantApi({ livePaymentsAllowed: false }),
      storeNames: ['Papelería Previa'],
    });
    const signals: unknown[] = [];
    services.bus.on('demo-mode', (signal) => signals.push(signal));
    await vi.waitFor(() => expect(view.querySelector('.onboarding__store')).not.toBeNull());
    expect(view.querySelector('.onboarding__store .at-badge')?.textContent).toBe(copy.stores.status.demo);

    submit(view, 'Abarrotes La Esquina');
    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));
    expect(view.textContent).toContain(copy.done.hackathonNote);
    expect(view.textContent).not.toContain(copy.done.demoNote);
    expect(signals).toContainEqual({ audience: 'merchant', simulated: true });
  });

  it('adds the new store to the list when the merchant goes back to the form', async () => {
    const { view } = await mount();
    submit(view, 'Abarrotes La Esquina');
    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));

    view.querySelector<HTMLButtonElement>('.onboarding__again')?.click();

    await vi.waitFor(() => expect(storeRows(view)).toHaveLength(1));
    expect(storeRows(view)[0]?.querySelector('.onboarding__store-name')?.textContent).toBe(
      'Abarrotes La Esquina',
    );
  });

  it('keeps the form and explains the failure', async () => {
    const { view, merchantApi } = await mount();
    merchantApi.fail = 'network-unavailable';
    submit(view, 'Abarrotes La Esquina');

    await vi.waitFor(() =>
      expect(view.querySelector('at-error-state .at-error__heading')?.textContent).toBe(
        copy.errors.offline.title,
      ),
    );
    expect(view.querySelector('form')).not.toBeNull();
    // The draft survives the re-render, so the merchant can fix it without retyping.
    expect((view.querySelector('#onboarding-name') as HTMLInputElement).value).toBe('Abarrotes La Esquina');
    expect(document.activeElement).toBe(view.querySelector('at-error-state .at-error__heading'));
  });

  it('sends the merchant back to sign in when the session expired while creating, saying why', async () => {
    const { view, merchantApi, navigate, services } = await mount();
    merchantApi.unauthorized = true;
    submit(view, 'Abarrotes La Esquina');

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(`${PATHS.merchantAuth}?motivo=sesion`, {
        replace: true,
      }),
    );
    expect(services.merchantSession.load()).toBeNull();
  });

  it('signs out from the band, revokes the session and forgets the store on the device', async () => {
    const { view, navigate, services, merchantApi } = await mount();
    submit(view, 'Abarrotes La Esquina');
    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));
    const signOut = vi.spyOn(merchantApi, 'signOut');

    view.querySelector<HTMLButtonElement>('.onboarding__band .at-button--small')?.click();

    expect(services.merchantSession.load()).toBeNull();
    expect(services.merchantStoreRecord.load()).toBeNull();
    expect(navigate).toHaveBeenCalledWith(PATHS.merchantAuth, { replace: true });
    // The local state is gone synchronously; the server call that clears the cookie follows.
    await vi.waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it('starts over from the empty form', async () => {
    const { view } = await mount();
    submit(view, 'Papelería Centro');
    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));

    view.querySelector<HTMLButtonElement>('.onboarding__again')?.click();

    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.heading));
    expect(EMPTY_FORM).toEqual({ kind: 'form', submitting: false, error: null, failure: null });
  });
});

describe('renaming and archiving a store from /alta (#385)', () => {
  const submit = (dialog: Element | null | undefined) =>
    dialog?.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));

  it('renames a store: the sheet starts with the current name and the list shows the new one', async () => {
    const { view } = await mount({ storeNames: ['Kati'], saveRecord: false });
    await vi.waitFor(() => expect(storeRows(view)).toHaveLength(1));

    const edit = view.querySelector<HTMLButtonElement>('.onboarding__store-edit');
    expect(edit?.getAttribute('aria-label')).toBe(copy.stores.editLabel('Kati'));
    edit?.click();
    const dialog = view.querySelector('dialog[data-sheet="edit"]');
    const name = dialog?.querySelector<HTMLInputElement>('input[name="name"]');
    expect(name?.value).toBe('Kati');
    if (!name) throw new Error('name input missing');

    name.value = 'K';
    submit(dialog);
    expect(dialog?.querySelector('.at-field__error')?.textContent).toBe(copy.stores.editSheet.nameError);

    name.value = 'Tienda de Katia';
    submit(dialog);
    await vi.waitFor(() =>
      expect(storeRows(view)[0]?.querySelector('.onboarding__store-name')?.textContent).toBe(
        'Tienda de Katia',
      ),
    );
    expect(view.querySelector('dialog[data-sheet="edit"]')).toBeNull();
    expect(view.querySelector('[role="status"].at-visually-hidden')?.textContent).toBe(
      copy.stores.renamed('Tienda de Katia'),
    );
  });

  it('archives a store after the confirmation, which starts on "Cancelar"', async () => {
    const { view, services } = await mount({ storeNames: ['Kati', 'Tienda de Katia'] });
    await vi.waitFor(() => expect(storeRows(view)).toHaveLength(2));

    view.querySelector<HTMLButtonElement>('.onboarding__store-archive')?.click();
    const dialog = view.querySelector('dialog[data-sheet="archive"]');
    expect(dialog?.querySelector('h2')?.textContent).toBe(copy.stores.archiveSheet.title('Kati'));
    expect(document.activeElement?.textContent).toBe(copy.stores.archiveSheet.cancel);

    submit(dialog);
    await vi.waitFor(() => expect(storeRows(view)).toHaveLength(1));
    expect(storeRows(view)[0]?.querySelector('.onboarding__store-name')?.textContent).toBe('Tienda de Katia');
    expect(view.querySelector('[role="status"].at-visually-hidden')?.textContent).toBe(
      copy.stores.archived('Kati'),
    );
    // The device still remembers the newest store, not the archived one.
    expect(services.merchantStoreRecord.load()?.name).toBe('Tienda de Katia');
  });

  it('offers no edit or archive on the offline fallback row', async () => {
    const { view } = await mount({
      storeNames: ['Kati'],
      beforeMount: (api) => {
        api.fail = 'network-unavailable';
      },
    });
    await vi.waitFor(() => expect(storeRows(view)).toHaveLength(1));
    expect(view.querySelector('.onboarding__store-edit')).toBeNull();
    expect(view.querySelector('.onboarding__store-archive')).toBeNull();
  });
});
