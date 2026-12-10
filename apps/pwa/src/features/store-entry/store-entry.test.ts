import { BARCODES } from '@al-tiro/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { storeEntryFeature } from './index';
import type { InMemoryShopperApi } from '../../services/api/in-memory-shopper-api';

import { StoreEntryView } from './store-entry-view';
import { StoreEntryService } from './store-entry.service';

defineElements();
if (!customElements.get('at-store-entry')) customElements.define('at-store-entry', StoreEntryView);

const copy = esMX.storeEntry;

/** A stored visit with one scanned product, as the scanner leaves it. */
const withOpenVisit = async (entryCode = 'demo') => {
  const setup = testServices();
  const first = await setup.services.api.startSession('demo');
  if (!first.ok) throw new Error(first.error);
  const scanned = await setup.services.api.scanItem(first.value.sessionId, BARCODES.ean13);
  if (!scanned.ok) throw new Error(scanned.error);
  setup.services.session.save({ ...first.value, cart: scanned.value }, entryCode);
  return { ...setup, sessionId: first.value.sessionId };
};

/** A stored visit that already paid, with its receipt remembered. */
const withPaidVisit = async () => {
  const setup = testServices();
  const first = await setup.services.api.startSession('demo');
  if (!first.ok) throw new Error(first.error);
  const sessionId = first.value.sessionId;
  await setup.services.api.scanItem(sessionId, BARCODES.ean13);
  await setup.services.api.createCheckout(sessionId, { kind: 'push', phone: '5512345678' });
  setup.api.settle(sessionId, 'paid');
  const locked = await setup.services.api.getCart(sessionId);
  if (!locked.ok) throw new Error(locked.error);
  setup.services.session.save({ ...first.value, cart: locked.value }, 'demo');
  setup.services.session.markCheckoutPaid();
  return { ...setup, sessionId };
};

describe('store entry service', () => {
  it('starts the visit and sends the buyer straight to the scanner (#341)', async () => {
    const { services } = testServices();
    const service = new StoreEntryService(services);

    expect(await service.enter('demo')).toEqual({ kind: 'scanner' });
    expect(services.session.entryCode()).toBe('demo');
    expect(services.session.load()?.store.name).toBe('Súper Al Tiro Demo');
  });

  it('sends the same store with an open cart straight back to the scanner, keeping the visit', async () => {
    const setup = await withOpenVisit();
    const service = new StoreEntryService(setup.services);

    expect(await service.enter('demo')).toEqual({ kind: 'scanner' });
    expect(setup.services.session.load()?.sessionId).toBe(setup.sessionId);
    expect(setup.services.session.load()?.cart.itemCount).toBe(1);
  });

  it('asks before replacing an open visit in another store, and starts over on request', async () => {
    const setup = await withOpenVisit('otra-tienda');
    const service = new StoreEntryService(setup.services);

    const state = await service.enter('demo');
    expect(state).toMatchObject({ kind: 'resume', reason: 'other-store' });
    expect(setup.services.session.entryCode()).toBe('otra-tienda');

    // "Empezar una compra nueva": the other store's cart is discarded and this store opens.
    expect(await service.enter('demo', { fresh: true })).toEqual({ kind: 'scanner' });
    expect(setup.services.session.entryCode()).toBe('demo');
    expect(setup.services.session.load()?.sessionId).not.toBe(setup.sessionId);
    expect(setup.services.session.load()?.cart.itemCount).toBe(0);
  });

  it('does not ask about an empty visit in another store: it just opens this one', async () => {
    const setup = testServices();
    const first = await setup.services.api.startSession('demo');
    if (!first.ok) throw new Error(first.error);
    setup.services.session.save(first.value, 'otra-tienda');

    expect(await new StoreEntryService(setup.services).enter('demo')).toEqual({ kind: 'scanner' });
    expect(setup.services.session.entryCode()).toBe('demo');
    expect(setup.services.session.load()?.sessionId).not.toBe(first.value.sessionId);
  });

  it('asks what to do with a paid visit in the same store and keeps its receipt', async () => {
    const setup = await withPaidVisit();
    const service = new StoreEntryService(setup.services);

    const state = await service.enter('demo');
    expect(state).toMatchObject({ kind: 'resume', reason: 'paid', session: { sessionId: setup.sessionId } });

    // "Empezar otra compra": the paid receipt stays reachable while the new visit opens.
    expect(await service.enter('demo', { fresh: true })).toEqual({ kind: 'scanner' });
    expect(setup.services.session.load()?.sessionId).not.toBe(setup.sessionId);
    expect(setup.services.session.lastReceipt()?.sessionId).toBe(setup.sessionId);
  });

  it('reports whether the store is simulated to the shell, on a new visit and when resuming (#213)', async () => {
    for (const paymentMode of ['demo', 'live'] as const) {
      const { services } = testServices(true, 'prompt', null, { paymentMode });
      const signals: unknown[] = [];
      services.bus.on('demo-mode', (signal) => signals.push(signal));
      const service = new StoreEntryService(services);
      await service.enter('demo');
      await service.enter('demo');
      const expected = { audience: 'shopper', simulated: paymentMode === 'demo' };
      expect(signals).toEqual([expected, expected]);
    }
  });

  it('explains why the store could not be opened', async () => {
    expect(await new StoreEntryService(testServices().services).enter('nope')).toEqual({
      kind: 'error',
      error: expect.objectContaining({ kind: 'not-found', code: 'store-not-found' }),
    });
    expect(await new StoreEntryService(testServices(false).services).enter('demo')).toEqual({
      kind: 'error',
      error: expect.objectContaining({ kind: 'offline', code: 'network-unavailable' }),
    });
  });

  it('clears the stale account hint and asks for a sign-in when the API rejects the buyer', async () => {
    const setup = testServices();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    setup.services.merchantSession.save({
      token: 'opaque',
      expiresAt,
      merchant: {
        id: 'account-1',
        name: 'Compradora',
        email: 'compradora@ejemplo.mx',
        role: 'buyer',
        storeId: null,
      },
    });
    (setup.services.api as InMemoryShopperApi).startSessionFail = 'unauthorized';

    const state = await new StoreEntryService(setup.services).enter('demo');

    expect(state).toEqual({ kind: 'session' });
    // The hint outlived its cookie: keeping it would loop the buyer between the home and here.
    expect(setup.services.merchantSession.load()).toBeNull();
  });
});

describe('store entry screen', () => {
  const mount = (storeCode: string, setup = testServices()) => {
    const navigate = vi.fn(() => Promise.resolve());
    const view = document.createElement('at-store-entry') as StoreEntryView;
    const context: ViewContext = {
      params: { storeCode },
      query: new URLSearchParams(),
      strings: esMX,
      services: setup.services,
      navigate,
    };
    view.context = context;
    document.body.replaceChildren(view);
    return { view, navigate, ...setup };
  };

  const h1 = (view: HTMLElement) => view.querySelector('h1')?.textContent;

  it('shows a loading state while opening the store, then goes to the scanner (#341)', async () => {
    const { view, navigate } = mount('demo');
    expect(view.getAttribute('aria-busy')).toBe('true');
    expect(h1(view)).toBe(copy.loading);

    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(PATHS.scanner, { replace: true }));
  });

  it('sends a buyer whose account session is gone to the login, remembering the store', async () => {
    const setup = testServices();
    (setup.services.api as InMemoryShopperApi).startSessionFail = 'unauthorized';
    const { view, navigate } = mount('demo', setup);

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        `${PATHS.access}?motivo=sesion&volver=${encodeURIComponent(PATHS.storeEntry('demo'))}`,
        { replace: true },
      ),
    );
    expect(setup.services.merchantSession.load()).toBeNull();
    expect(view.textContent).not.toContain(copy.resume.heading);
  });

  it('asks before replacing a visit in another store, and starts over on request', async () => {
    const setup = await withOpenVisit('otra-tienda');
    const { view, navigate } = mount('demo', setup);

    await vi.waitFor(() => expect(h1(view)).toBe(copy.resume.heading));
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(view.querySelector('.at-chip')?.textContent).toBe('Súper Al Tiro Demo');
    expect(view.querySelector('.at-row__meta')?.textContent).toBe(copy.resume.items(1));
    expect(view.querySelector<HTMLAnchorElement>('a.at-button--primary')?.getAttribute('href')).toBe(
      PATHS.scanner,
    );

    view.querySelector<HTMLButtonElement>('.at-button--ghost')?.click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(PATHS.scanner, { replace: true }));
    expect(setup.services.session.entryCode()).toBe('demo');
  });

  it('offers the receipt of a paid visit and the way to a new purchase (#292, #341)', async () => {
    const setup = await withPaidVisit();
    const { view } = mount('demo', setup);

    await vi.waitFor(() => expect(h1(view)).toBe(copy.resume.paid.heading));
    expect(view.querySelector<HTMLAnchorElement>('a.at-button--primary')?.getAttribute('href')).toBe(
      PATHS.receipt,
    );
    expect(view.querySelector<HTMLAnchorElement>('a.at-button--primary')?.textContent).toContain(
      copy.resume.paid.receipt,
    );
    expect(view.querySelector<HTMLButtonElement>('.at-button--ghost')?.textContent).toBe(
      copy.resume.paid.startOver,
    );
  });

  it('enters by itself when the connection comes back', async () => {
    const setup = testServices(false);
    const { view, navigate } = mount('demo', setup);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.errors.offline.title));
    setup.connectivity.set(true);
    setup.services.bus.emit('connectivity-changed', { online: true });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(PATHS.scanner, { replace: true }));
  });

  it('sends an unknown store home and retries other failures', async () => {
    const { view } = mount('nope');
    await vi.waitFor(() => expect(h1(view)).toBe(copy.errors.notFound.title));
    expect(view.querySelector('at-error-state a')?.getAttribute('href')).toBe(PATHS.home);

    const offline = mount('demo', testServices(false));
    await vi.waitFor(() => expect(h1(offline.view)).toBe(copy.errors.offline.title));
    // A failure worth reporting carries the reference the shopper can show staff.
    expect(offline.view.textContent).toContain('Código de referencia: ALT-');
    offline.connectivity.set(true);
    offline.view.querySelector<HTMLButtonElement>('at-error-state button')?.click();
    await vi.waitFor(() => expect(offline.navigate).toHaveBeenCalledWith(PATHS.scanner, { replace: true }));
    offline.view.remove(); // stops listening
  });

  it('is registered at the address other screens link to', async () => {
    expect(compileRoute(storeEntryFeature.path).match(PATHS.storeEntry('demo'))).toEqual({
      storeCode: 'demo',
    });
    expect(storeEntryFeature.title(esMX)).toBe(copy.title);
    expect(await storeEntryFeature.load()).toBe('at-store-entry');
  });
});
