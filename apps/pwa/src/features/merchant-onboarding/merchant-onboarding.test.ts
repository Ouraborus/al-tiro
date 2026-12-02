import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { testServices } from '../../app/test-support';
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

const mount = (merchantApi = new InMemoryMerchantApi()) => {
  const setup = testServices(true, 'granted', null, { merchantApi });
  const view = document.createElement('at-merchant-onboarding') as MerchantOnboardingView;
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services: setup.services,
    navigate: vi.fn(() => Promise.resolve()),
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, merchantApi, ...setup };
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
  it('does not call the API when the name cannot work', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const service = new OnboardingService(testServices(true, 'granted', null, { merchantApi }).services);

    expect(await service.create(' ', '')).toEqual({ ok: false, error: 'name' });
    expect(merchantApi.requests).toEqual([]);
  });

  it('copies the demo catalog so the new store is shoppable', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const service = new OnboardingService(testServices(true, 'granted', null, { merchantApi }).services);

    const result = await service.create(' Abarrotes La Esquina ', ' Centro ');
    expect(result.ok && result.store.entryCode).toBe('abarrotes-la-esquina');
    expect(merchantApi.requests).toEqual([
      { name: 'Abarrotes La Esquina', branch: 'Centro', copyCatalogFrom: 'demo' },
    ]);
  });
});

describe('onboarding screen', () => {
  it('asks for the store name and says what it gets', () => {
    const { view } = mount();

    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
    expect(view.querySelector('label[for="onboarding-name"]')?.textContent).toBe(copy.name);
    expect(view.querySelector('label[for="onboarding-branch"]')?.textContent).toBe(copy.branch);
    expect(view.querySelector('.at-button--primary')?.textContent).toBe(copy.submit);
  });

  it('shows the entry QR and the code once the store exists', async () => {
    const { view } = mount();
    submit(view, 'Abarrotes La Esquina', 'Centro');

    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));
    expect(view.querySelector('.onboarding__qr-code, .onboarding__qr')).not.toBeNull();
    expect(view.querySelector('.onboarding__code-value')?.textContent).toBe('abarrotes-la-esquina');
    expect(view.querySelector<HTMLAnchorElement>('.onboarding__content a')?.getAttribute('href')).toBe(
      '/s/abarrotes-la-esquina',
    );
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(view.textContent).toContain(copy.done.demoNote);
  });

  it('keeps the form and explains the failure', async () => {
    const { view } = mount(new InMemoryMerchantApi({ fail: 'network-unavailable' }));
    submit(view, 'Abarrotes La Esquina');

    await vi.waitFor(() =>
      expect(view.querySelector('.onboarding__error')?.textContent).toBe(copy.errors.offline),
    );
    expect(view.querySelector('form')).not.toBeNull();
    expect(document.activeElement).toBe(view.querySelector('.onboarding__error'));
  });

  it('starts over from the empty form', async () => {
    const { view } = mount();
    submit(view, 'Papelería Centro');
    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.done.heading));

    view.querySelector<HTMLButtonElement>('.at-button--ghost')?.click();

    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.heading));
    expect(EMPTY_FORM).toEqual({ kind: 'form', submitting: false, error: null });
  });
});
