import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { signInTestMerchant, testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { InMemoryMerchantApi } from '../../services/api/in-memory-merchant-api';
import { defineElements } from '../../ui';
import { MerchantOnboardingView } from './merchant-onboarding-view';
import { EMPTY_FORM, nameProblem, onboardingError } from './merchant-onboarding-state';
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
const mount = async (merchantApi = new InMemoryMerchantApi()) => {
  const setup = setupServices(merchantApi);
  await signInTestMerchant(merchantApi, setup.services);
  const { view, navigate } = mountView(setup.services);
  return { view, merchantApi, navigate, ...setup };
};

const submit = (view: HTMLElement, name: string, branch = ''): void => {
  (view.querySelector('#onboarding-name') as HTMLInputElement).value = name;
  (view.querySelector('#onboarding-branch') as HTMLInputElement).value = branch;
  view.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
};

describe('onboarding state', () => {
  it('requires a readable store name', () => {
    expect(nameProblem(' A ')).toBe(true);
    expect(nameProblem('x'.repeat(81))).toBe(true);
    expect(nameProblem('Abarrotes La Esquina')).toBe(false);
  });

  it('maps API failures to what the form shows', () => {
    expect(onboardingError('validation-failed')).toBe('name');
    expect(onboardingError('entry-code-taken')).toBe('name');
    expect(onboardingError('network-unavailable')).toBe('offline');
    expect(onboardingError('internal-error')).toBe('unavailable');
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
    expect(merchantApi.requests).toEqual([]);
  });

  it('does not call the API when the name cannot work', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const service = new OnboardingService(setup.services);

    expect(await service.create(' ', '')).toEqual({ ok: false, error: 'name' });
    expect(merchantApi.requests).toEqual([]);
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

  it('shows the entry QR, offers the payment-account step and says payments are simulated', async () => {
    const { view, navigate } = await mount();
    submit(view, 'Abarrotes La Esquina', 'Centro');

    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));
    expect(view.querySelector('.onboarding__qr')).not.toBeNull();
    expect(view.querySelector('.onboarding__code-value')?.textContent).toBe('abarrotes-la-esquina');
    expect(view.querySelector<HTMLAnchorElement>('.onboarding__open')?.getAttribute('href')).toBe(
      '/s/abarrotes-la-esquina',
    );
    expect(view.querySelector<HTMLAnchorElement>('.onboarding__connect')?.getAttribute('href')).toBe(
      PATHS.merchantPayments('store-1'),
    );
    expect(view.textContent).toContain(copy.done.demoNote);
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps the form and explains the failure', async () => {
    const { view, merchantApi } = await mount();
    merchantApi.fail = 'network-unavailable';
    submit(view, 'Abarrotes La Esquina');

    await vi.waitFor(() =>
      expect(view.querySelector('.onboarding__error')?.textContent).toBe(copy.errors.offline),
    );
    expect(view.querySelector('form')).not.toBeNull();
    expect(document.activeElement).toBe(view.querySelector('.onboarding__error'));
  });

  it('sends the merchant back to sign in when the session expired, saying why', async () => {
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

  it('signs out from the band and forgets the store on the device', async () => {
    const { view, navigate, services } = await mount();
    submit(view, 'Abarrotes La Esquina');
    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));

    view.querySelector<HTMLButtonElement>('.onboarding__band .at-button--small')?.click();

    expect(services.merchantSession.load()).toBeNull();
    expect(services.merchantStoreRecord.load()).toBeNull();
    expect(navigate).toHaveBeenCalledWith(PATHS.merchantAuth, { replace: true });
  });

  it('starts over from the empty form', async () => {
    const { view } = await mount();
    submit(view, 'Papelería Centro');
    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));

    view.querySelector<HTMLButtonElement>('.onboarding__again')?.click();

    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.heading));
    expect(EMPTY_FORM).toEqual({ kind: 'form', submitting: false, error: null });
  });
});

describe('returning merchant', () => {
  it('links to the dashboard from the store form when a store was already registered', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = setupServices(merchantApi);
    await signInTestMerchant(merchantApi, setup.services);
    const token = setup.services.merchantSession.token();
    if (!token) throw new Error('The test merchant is not signed in');
    const created = await merchantApi.createStore(token, { name: 'Abarrotes La Esquina' });
    if (!created.ok) throw new Error(`Could not create the test store: ${created.error}`);
    setup.services.merchantStoreRecord.save(created.value);

    const { view } = mountView(setup.services);
    expect(view.querySelector<HTMLAnchorElement>('.onboarding__metrics')?.getAttribute('href')).toBe(
      PATHS.merchantMetrics,
    );
  });
});
