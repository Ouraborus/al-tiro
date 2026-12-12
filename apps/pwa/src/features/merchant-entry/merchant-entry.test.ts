import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { signInTestMerchant, testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { InMemoryMerchantApi } from '../../services/api/in-memory-merchant-api';
import { defineElements } from '../../ui';
import { MerchantEntryView } from './merchant-entry-view';

defineElements();
if (!customElements.get('at-merchant-entry')) {
  customElements.define('at-merchant-entry', MerchantEntryView);
}

const copy = esMX.merchantEntry;

/** A seller with `count` stores, signed in, and the screen mounted on the first store. */
const mount = async (
  options: {
    readonly storeId?: string;
    readonly signIn?: boolean;
    readonly stores?: number;
    readonly merchantApi?: InMemoryMerchantApi;
    /** Collects the shell signals the screen reports, for the demo-mode notice. */
    readonly signals?: unknown[];
  } = {},
) => {
  const merchantApi = options.merchantApi ?? new InMemoryMerchantApi();
  const setup = testServices(true, 'granted', null, { merchantApi });
  if (options.signals !== undefined) {
    setup.services.bus.on('demo-mode', (signal) => options.signals?.push(signal));
  }
  const created: string[] = [];
  if (options.signIn !== false) {
    await signInTestMerchant(merchantApi, setup.services);
    for (let index = 0; index < (options.stores ?? 1); index += 1) {
      const result = await merchantApi.createStore({ name: `Abarrotes ${index + 1}` });
      if (!result.ok) throw new Error(result.error);
      created.push(result.value.id);
    }
  }
  const storeId = options.storeId ?? created[0] ?? 'store-missing';
  const navigate = vi.fn(() => Promise.resolve());
  const view = document.createElement('at-merchant-entry') as MerchantEntryView;
  const context: ViewContext = {
    params: { storeId },
    query: new URLSearchParams(),
    strings: esMX,
    services: setup.services,
    navigate,
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, navigate, merchantApi, services: setup.services, storeId, created };
};

const h1 = (view: HTMLElement) => view.querySelector('h1')?.textContent;

describe('merchant entry preview screen', () => {
  // HACKATHON(#31): remove after Hackatón México 2026
  it('tells the shell the store is a hackathon demo so its notice can follow', async () => {
    const signals: unknown[] = [];
    await mount({ merchantApi: new InMemoryMerchantApi({ livePaymentsAllowed: false }), signals });
    await vi.waitFor(() => expect(signals).toContainEqual({ audience: 'merchant', simulated: true }));
  });

  // HACKATHON(#31): remove after Hackatón México 2026
  it('reports a live store without the demo signal', async () => {
    const signals: unknown[] = [];
    await mount({ merchantApi: new InMemoryMerchantApi({ livePaymentsAllowed: true }), signals });
    await vi.waitFor(() => expect(signals).toContainEqual({ audience: 'merchant', simulated: false }));
  });

  it('shows the QR, the code and the link of the store the seller picked', async () => {
    const { view, merchantApi, created } = await mount();
    const stores = await merchantApi.listStores();
    if (!stores.ok) throw new Error(stores.error);
    const store = stores.value.stores[0];

    await vi.waitFor(() => expect(h1(view)).toBe(copy.heading));
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(view.querySelector('.merchant-entry__store')?.textContent).toBe(store?.name);
    expect(view.querySelector('code.merchant-entry__code')?.textContent).toBe(store?.entryCode);
    expect(view.querySelector('.merchant-entry__url')?.textContent).toContain(`/s/${store?.entryCode}`);
    const qr = view.querySelector('.merchant-entry__qr');
    expect(qr?.getAttribute('role')).toBe('img');
    expect(qr?.getAttribute('aria-label')).toBe(copy.qrLabel(store?.name ?? ''));
    const back = view.querySelector<HTMLAnchorElement>('.merchant-entry__back');
    expect(back?.getAttribute('href')).toBe(PATHS.merchantOnboarding);
    expect(created).toHaveLength(1);
  });

  it('shows every store the seller owns on its own address', async () => {
    const { view, merchantApi, created } = await mount({ stores: 2 });
    if (created.length !== 2) throw new Error('fixture expected two stores');
    const stores = await merchantApi.listStores();
    if (!stores.ok) throw new Error(stores.error);
    const second = stores.value.stores[1];

    // The screen is mounted on the first store; remounting on the second shows that one.
    view.remove();
    const merchantApi2 = merchantApi;
    void merchantApi2;
    const secondView = document.createElement('at-merchant-entry') as MerchantEntryView;
    const navigate = vi.fn(() => Promise.resolve());
    secondView.context = {
      params: { storeId: second?.id ?? '' },
      query: new URLSearchParams(),
      strings: esMX,
      services: testServices(true, 'granted', null, { merchantApi }).services,
      navigate,
    };
    document.body.replaceChildren(secondView);
    await vi.waitFor(() =>
      expect(secondView.querySelector('code.merchant-entry__code')?.textContent).toBe(second?.entryCode),
    );
  });

  it('says the store is not in the account instead of fetching it by id', async () => {
    const { view } = await mount({ storeId: 'store-someone-else' });

    await vi.waitFor(() =>
      expect(view.querySelector('at-error-state .at-error__heading')?.textContent).toBe(copy.missing.title),
    );
    const action = view.querySelector<HTMLAnchorElement>('at-error-state a');
    expect(action?.getAttribute('href')).toBe(PATHS.merchantOnboarding);
  });

  it('sends a seller whose account session is gone back to the login', async () => {
    const { view, navigate, services } = await mount({ signIn: false });

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        `${PATHS.access}?motivo=sesion&volver=${encodeURIComponent(PATHS.merchantEntry('store-missing'))}`,
        { replace: true },
      ),
    );
    expect(services.merchantSession.load()).toBeNull();
    expect(view.querySelector('h1')).not.toBeNull();
  });
});
