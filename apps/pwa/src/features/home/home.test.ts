import type { StoreDirectoryEntryDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { failure, success } from '../../services/api/shopper-api';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { HomeView } from './home-view';
import { homeFeature } from './index';

defineElements();
if (!customElements.get('at-home')) customElements.define('at-home', HomeView);

const FIXTURES: readonly StoreDirectoryEntryDto[] = [
  { name: 'Abarrotes La Esquina', entryCode: 'abarrotes', paymentMode: 'demo' },
  { name: 'Súper Al Tiro Demo', entryCode: 'demo', paymentMode: 'demo' },
  { name: 'Tienda de Katia', entryCode: 'katia', paymentMode: 'live' },
];

const mount = (
  directory: readonly StoreDirectoryEntryDto[] = FIXTURES,
  prepare?: (services: ReturnType<typeof testServices>['services']) => void,
): HomeView => {
  const view = document.createElement('at-home') as HomeView;
  const services = testServices(true, 'prompt', null, { storeDirectory: directory }).services;
  prepare?.(services);
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services,
    navigate: vi.fn(() => Promise.resolve()),
  };
  view.context = context;
  document.body.replaceChildren(view);
  return view;
};

const copy = esMX.home;

describe('home screen', () => {
  it('tells the shopper to scan the store QR and lists every store in the directory', async () => {
    const view = mount();
    expect(view.querySelector('h1')?.textContent).toBe(copy.title);
    expect(view.querySelector('.home__body')?.textContent).toBe(copy.body);
    expect(view.querySelector('.home__section-title')?.textContent).toBe(copy.storesTitle);

    await vi.waitFor(() => expect(view.querySelectorAll('.home__store')).toHaveLength(3));
    const links = [...view.querySelectorAll<HTMLAnchorElement>('.home__store')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/s/abarrotes', '/s/demo', '/s/katia']);
    expect(links.map((a) => a.querySelector('.home__store-name')?.textContent)).toEqual(
      FIXTURES.map((s) => s.name),
    );
    // A demonstration store says so; a live one keeps naming the real CoDi charge.
    expect(links.map((a) => a.querySelector('.at-badge')?.textContent)).toEqual([
      copy.demonstration,
      copy.demonstration,
      copy.live,
    ]);
    expect(view.querySelector('.home__stores')?.hasAttribute('hidden')).toBe(false);
    // The buyer's home has no seller link: one role per account (ADR-0020).
    expect(view.querySelector('.home__merchant-link:not(.home__privacy-link)')).toBeNull();
    expect(view.querySelector('.home__privacy-link')?.getAttribute('href')).toBe('/privacidad');
  });

  it('shows skeleton rows while the list arrives, then says when there is nothing to list', async () => {
    const view = mount([]);
    expect(view.querySelectorAll('.home__store-skeleton')).toHaveLength(2);
    expect(view.querySelector('.home__stores')?.getAttribute('aria-busy')).toBe('true');
    await vi.waitFor(() =>
      expect(view.querySelector('.home__stores')?.getAttribute('aria-busy')).toBe('false'),
    );
    expect(view.querySelector('.home__stores')?.hasAttribute('hidden')).toBe(false);
    expect(view.querySelector('.home__stores-empty')?.textContent).toBe(copy.storesEmpty);
    expect(view.querySelectorAll('.home__store')).toHaveLength(0);
  });

  it('reports a directory that could not be read and lets the shopper retry', async () => {
    let services: ReturnType<typeof testServices>['services'] | undefined;
    const view = mount(FIXTURES, (created) => {
      services = created;
      vi.spyOn(created.api, 'listStoreDirectory').mockResolvedValue(failure('network-unavailable', 0));
    });
    await vi.waitFor(() => expect(view.querySelector('.home__stores-problem')).not.toBeNull());
    expect(view.querySelector('.home__stores-problem-body')?.textContent).toBe(copy.storesError);
    expect(view.querySelector('.home__stores')?.hasAttribute('hidden')).toBe(false);

    if (!services) throw new Error('test services were not created');
    vi.mocked(services.api.listStoreDirectory).mockResolvedValue(success({ stores: [...FIXTURES] }));
    view.querySelector<HTMLButtonElement>('.home__stores-problem button')?.click();
    await vi.waitFor(() => expect(view.querySelectorAll('.home__store')).toHaveLength(3));
    expect(view.querySelector('.home__stores-problem')).toBeNull();
  });

  it('is registered at the buyer home address, /tiendas (#362)', async () => {
    expect(compileRoute(homeFeature.path).match('/tiendas')).toEqual({});
    expect(compileRoute(homeFeature.path).match('/')).toBeNull();
    expect(homeFeature.title(esMX)).toBe(copy.title);
    expect(await homeFeature.load()).toBe('at-home');
  });
});
