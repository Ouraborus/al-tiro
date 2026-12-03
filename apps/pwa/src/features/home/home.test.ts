import type { DemoStoreDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { HomeView } from './home-view';
import { homeFeature } from './index';

defineElements();
if (!customElements.get('at-home')) customElements.define('at-home', HomeView);

const FIXTURES: readonly DemoStoreDto[] = [
  { name: 'Súper Al Tiro Demo', entryCode: 'demo', paymentMode: 'demo' },
  { name: 'Tienda de Katia', entryCode: 'katia', paymentMode: 'live' },
];

const mount = (demoStores: readonly DemoStoreDto[] = FIXTURES): HomeView => {
  const view = document.createElement('at-home') as HomeView;
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services: testServices(true, 'prompt', null, { demoStores }).services,
    navigate: vi.fn(() => Promise.resolve()),
  };
  view.context = context;
  document.body.replaceChildren(view);
  return view;
};

const copy = esMX.home;

describe('home screen', () => {
  it('tells the shopper to scan the store QR and offers the demonstration stores', async () => {
    const view = mount();
    expect(view.querySelector('h1')?.textContent).toBe(copy.title);
    expect(view.querySelector('.home__body')?.textContent).toBe(copy.body);

    await vi.waitFor(() => expect(view.querySelectorAll('.home__store')).toHaveLength(2));
    const links = [...view.querySelectorAll<HTMLAnchorElement>('.home__store')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/s/demo', '/s/katia']);
    expect(links.map((a) => a.querySelector('.home__store-name')?.textContent)).toEqual(
      FIXTURES.map((s) => s.name),
    );
    expect(links.map((a) => a.querySelector('.at-badge')?.textContent)).toEqual([copy.simulated, copy.live]);
    expect(view.querySelector('.home__stores')?.hasAttribute('hidden')).toBe(false);
    expect(view.querySelector('.home__merchant-link:not(.home__privacy-link)')?.getAttribute('href')).toBe(
      '/alta',
    );
    expect(view.querySelector('.home__privacy-link')?.getAttribute('href')).toBe('/privacidad');
  });

  it('keeps the store section out of the way when there is nothing to list', async () => {
    const view = mount([]);
    expect(view.querySelector('.home__stores')?.hasAttribute('hidden')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(view.querySelector('.home__stores')?.hasAttribute('hidden')).toBe(true);
  });

  it('is registered at the root address', async () => {
    expect(compileRoute(homeFeature.path).match('/')).toEqual({});
    expect(homeFeature.title(esMX)).toBe(copy.title);
    expect(await homeFeature.load()).toBe('at-home');
  });
});
