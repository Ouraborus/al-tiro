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

describe('store entry service', () => {
  it('starts a new visit when the stored one is already paid, and keeps its receipt (#292)', async () => {
    const setup = testServices();
    const service = new StoreEntryService(setup.services);
    const first = await service.enter('demo');
    if (first.kind !== 'welcome') throw new Error(first.kind);
    const paidId = first.session.sessionId;
    await setup.api.scanItem(paidId, BARCODES.ean13);
    await setup.api.createCheckout(paidId, { kind: 'push', phone: '5512345678' });
    setup.api.settle(paidId, 'paid');
    // What the payment screen leaves on the device: the frozen cart it last read.
    const locked = await setup.api.getCart(paidId);
    if (!locked.ok) throw new Error(locked.error);
    setup.services.session.saveCart(locked.value);

    // The same QR must not offer "Seguir comprando" for a visit that is over.
    const second = await service.enter('demo');

    expect(second).toMatchObject({ kind: 'welcome' });
    if (second.kind !== 'welcome') throw new Error(second.kind);
    expect(second.session.sessionId).not.toBe(paidId);
    // The paid visit's receipt stays reachable until it expires.
    expect(setup.services.session.lastReceipt()?.sessionId).toBe(paidId);
  });

  it('opens a new visit, remembers the QR it came from and asks for the camera once', async () => {
    const { services, camera } = testServices();
    const service = new StoreEntryService(services);
    const state = await service.enter('demo');
    expect(state).toMatchObject({ kind: 'welcome', firstVisit: true, askCamera: true });
    expect(services.session.entryCode()).toBe('demo');

    await service.begin(true);
    expect(camera.requests).toBe(1);
    expect(services.preferences.has('intro-seen')).toBe(true);
    await service.begin(false);
    expect(camera.requests).toBe(1);
  });

  it('resumes the open visit when the same QR is scanned again, and starts over on request', async () => {
    const { services } = testServices();
    const service = new StoreEntryService(services);
    const first = await service.enter('demo');
    if (first.kind !== 'welcome') throw new Error(first.kind);
    await services.api.scanItem(first.session.sessionId, BARCODES.ean13);
    services.session.saveCart({ ...first.session.cart, itemCount: 1, totalCentavos: 2_650 });

    expect(await service.enter('demo')).toMatchObject({
      kind: 'resume',
      session: { cart: { itemCount: 1 } },
    });

    await services.scans.scan(first.session.sessionId, BARCODES.ean13);
    const fresh = await service.enter('demo', { fresh: true });
    expect(fresh).toMatchObject({ kind: 'welcome', firstVisit: true, session: { cart: { itemCount: 0 } } });
    expect(services.scans.pending(first.session.sessionId)).toBe(0);
  });

  it('reports whether the store is simulated to the shell, on a new visit and on a resume (#213)', async () => {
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

  it('skips the camera explanation when access is already decided', async () => {
    for (const access of ['granted', 'denied', 'unsupported'] as const) {
      const { services } = testServices(true, access);
      expect(await new StoreEntryService(services).enter('demo')).toMatchObject({ askCamera: false });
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

  it('shows a loading state, then the store, the steps and the camera primer', async () => {
    const { view } = mount('demo');
    expect(view.getAttribute('aria-busy')).toBe('true');
    expect(h1(view)).toBe(copy.loading);

    await vi.waitFor(() => expect(h1(view)).toBe(copy.heading));
    expect(view.hasAttribute('aria-busy')).toBe(false);
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(view.querySelector('.at-chip')?.textContent).toBe('Súper Al Tiro Demo');
    expect([...view.querySelectorAll('ol li .at-row__title')].map((n) => n.textContent)).toEqual(
      copy.steps.map((s) => s.title),
    );
    // The simulated store is announced by the shell's demo-mode notice, not by this screen.
    expect(view.querySelector('.store-entry__demo-note')).toBeNull();
    const note = view.querySelector('.store-entry__camera-note');
    expect(note?.textContent).toBe(copy.cameraNote);
    expect(view.querySelector('.store-entry__actions button')?.getAttribute('aria-describedby')).toBe(
      note?.id,
    );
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
    expect(view.textContent).not.toContain(copy.heading);
  });

  it('does not claim simulated payments in a store that charges real CoDi', async () => {
    const { view } = mount('demo', testServices(true, 'prompt', null, { paymentMode: 'live' }));
    await vi.waitFor(() => expect(h1(view)).toBe(copy.heading));
    expect(view.querySelector('.store-entry__demo-note')).toBeNull();
  });

  it('asks for the camera from the start button, then goes to the scanner', async () => {
    const setup = testServices();
    const { view, navigate, camera } = mount('demo', setup);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.heading));
    const start = view.querySelector<HTMLButtonElement>('.store-entry__actions button');
    start?.click();
    expect(start?.getAttribute('aria-busy')).toBe('true');
    expect(start?.textContent).toContain(copy.starting);
    start?.click(); // a second tap while busy does nothing
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(PATHS.scanner));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(camera.requests).toBe(1);
  });

  it('folds the steps away on later visits', async () => {
    const setup = testServices(true, 'granted');
    setup.services.preferences.set('intro-seen');
    const { view } = mount('demo', setup);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.heading));
    expect(view.querySelector('details summary')?.textContent).toBe(copy.howItWorksAgain);
    expect(view.querySelector('details')?.open).toBe(false);
    expect(view.querySelector('.store-entry__camera-note')).toBeNull();
  });

  it('resumes an open visit with its cart, or starts over', async () => {
    const setup = testServices();
    await new StoreEntryService(setup.services).enter('demo');
    const { view } = mount('demo', setup);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.resume.heading));
    expect(view.querySelector('.at-row__meta')?.textContent).toBe(copy.resume.items(0));
    expect(view.querySelector('at-price')?.getAttribute('centavos')).toBe('0');
    expect(view.querySelector<HTMLAnchorElement>('a.at-button--primary')?.getAttribute('href')).toBe(
      PATHS.scanner,
    );

    view.querySelector<HTMLButtonElement>('.at-button--ghost')?.click();
    await vi.waitFor(() => expect(h1(view)).toBe(copy.heading));
    expect([1, 3].map(copy.resume.items)).toEqual(['1 producto', '3 productos']);
  });

  it('enters by itself when the connection comes back', async () => {
    const setup = testServices(false);
    const { view } = mount('demo', setup);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.errors.offline.title));
    setup.connectivity.set(true);
    setup.services.bus.emit('connectivity-changed', { online: true });
    await vi.waitFor(() => expect(h1(view)).toBe(copy.heading));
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
    await vi.waitFor(() => expect(h1(offline.view)).toBe(copy.heading));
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
