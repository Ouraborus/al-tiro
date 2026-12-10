import type { CartDto, CartLineDto } from '@al-tiro/contracts';
import { BARCODES } from '@al-tiro/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import type { ScannerFailure } from '../../services/scanner/barcode-scanner';
import { defineElements } from '../../ui';
import { scannerFeature } from './index';
import { changedLine } from './scanner-state';
import { ScannerView } from './scanner-view';
import { CODE_RELEASE_MS, ScannerService } from './scanner.service';

defineElements();
if (!customElements.get('at-scanner')) customElements.define('at-scanner', ScannerView);

const copy = esMX.scanner;
const MILK = BARCODES.ean13; // in the in-memory catalog
const UNKNOWN = BARCODES.ean8; // valid, not in the catalog

/** Services with an open visit, as the entry screen leaves them. */
const withVisit = async (online = true, failure: ScannerFailure | null = null) => {
  const setup = testServices(true, 'granted', failure);
  const session = await setup.api.startSession('demo');
  if (!session.ok) throw new Error(session.error);
  setup.services.session.save(session.value, 'demo');
  setup.connectivity.set(online);
  return { ...setup, sessionId: session.value.sessionId };
};

describe('scanner service', () => {
  it('counts a product once per stay in front of the camera, and can undo it', async () => {
    let now = 0;
    const { services } = await withVisit();
    const service = new ScannerService(services, () => now);

    service.observe(MILK);
    const added = await service.add(MILK, 'camera');
    expect(added).toMatchObject({ kind: 'added', line: { quantity: 1 }, undo: { previousQuantity: 0 } });

    // Still pointed at the same code, seconds later: never counted twice.
    now += 5_000;
    service.observe(MILK);
    expect(await service.add(MILK, 'camera')).toEqual({ kind: 'ignored' });
    expect(await service.add(MILK, 'manual')).toMatchObject({ kind: 'added', undo: { previousQuantity: 1 } });

    // It leaves the camera long enough and comes back: a new scan.
    now += CODE_RELEASE_MS + 1;
    service.observe(null);
    service.observe(MILK);
    const third = await service.add(MILK, 'camera');
    expect(third).toMatchObject({ kind: 'added', cart: { itemCount: 3 } });
    expect(services.session.load()?.cart.itemCount).toBe(3);

    if (third.kind !== 'added') throw new Error(third.kind);
    expect(await service.undo(third.undo)).toMatchObject({ ok: true, value: { itemCount: 2 } });
    if (added.kind !== 'added') throw new Error(added.kind);
    expect(await service.undo({ ...added.undo, previousQuantity: 0 })).toMatchObject({
      ok: true,
      value: { itemCount: 0 },
    });
  });

  it('answers a failed undo instead of silently keeping the item', async () => {
    const setup = await withVisit();
    const service = new ScannerService(setup.services);
    service.observe(MILK);
    const added = await service.add(MILK, 'camera');
    if (added.kind !== 'added') throw new Error(added.kind);

    // Offline the request never leaves the phone, but the shopper must learn why the tap did
    // nothing (AGENTS.md §4.7); the item stays in the cart until it can be removed.
    setup.connectivity.set(false);
    expect(await service.undo(added.undo)).toEqual({
      ok: false,
      error: expect.objectContaining({ kind: 'offline', code: 'network-unavailable' }),
    });
    expect(setup.services.session.load()?.cart.itemCount).toBe(1);
  });

  it('answers problems, and keeps scans for later without signal', async () => {
    const { services } = await withVisit();
    const service = new ScannerService(services);
    service.observe(UNKNOWN);
    expect(await service.add(UNKNOWN, 'camera')).toEqual({
      kind: 'problem',
      error: expect.objectContaining({ kind: 'not-found', code: 'product-not-found' }),
    });
    // The failing code stays counted while it is in view: no retry storm.
    expect(await service.add(UNKNOWN, 'camera')).toEqual({ kind: 'ignored' });
    expect(await service.add('123', 'manual')).toEqual({
      kind: 'problem',
      error: expect.objectContaining({ kind: 'invalid-input', code: 'invalid-barcode' }),
    });
    expect(await service.add('123', 'camera')).toEqual({ kind: 'ignored' });

    const offline = await withVisit(false);
    const queued = new ScannerService(offline.services);
    queued.observe(MILK);
    expect(await queued.add(MILK, 'camera')).toEqual({ kind: 'queued', pending: 1 });
    expect(queued.pending()).toBe(1);

    const none = testServices();
    expect(await new ScannerService(none.services).add(MILK, 'manual')).toEqual({
      kind: 'problem',
      error: expect.objectContaining({ kind: 'expired-visit', code: 'session-expired' }),
    });
    expect(new ScannerService(none.services).pending()).toBe(0);
  });

  it('reports a paid visit as visit-paid and never forgets it (#292)', async () => {
    const { services, api, sessionId } = await withVisit();
    await api.scanItem(sessionId, MILK);
    await api.createCheckout(sessionId, { kind: 'push', phone: '5512345678' });
    api.settle(sessionId, 'paid');

    const result = await new ScannerService(services).add(MILK, 'manual');

    expect(result).toMatchObject({
      kind: 'problem',
      error: { kind: 'visit-paid', code: 'visit-completed' },
    });
    // The session id is the receipt's credential: a completed visit is not a gone visit.
    expect(services.session.load()?.sessionId).toBe(sessionId);
  });

  it('ends the visit on the device when the server says it expired', async () => {
    const { services, api, sessionId } = await withVisit();
    vi.spyOn(api, 'scanItem').mockResolvedValue({
      ok: false,
      error: 'session-expired',
      status: 410,
    });
    const service = new ScannerService(services);

    const result = await service.add(MILK, 'manual');

    expect(result).toMatchObject({ kind: 'problem', error: { kind: 'expired-visit' } });
    // No queued scan is retried forever against the dead session, and a re-entry starts fresh.
    expect(services.scans.pending(sessionId)).toBe(0);
    expect(services.session.load()).toBeNull();
  });

  it('finds the changed line', () => {
    const line: CartLineDto = {
      kind: 'unit',
      key: 'a',
      productId: 'a',
      name: 'A',
      unitPriceCentavos: 100,
      quantity: 1,
      totalCentavos: 100,
    };
    const cart: CartDto = {
      id: 'c',
      status: 'open',
      lines: [line],
      itemCount: 1,
      totalCentavos: 100,
      discounts: [],
      payableCentavos: 100,
    };
    expect(changedLine(null, cart)).toEqual({ line, previousQuantity: 0 });
    expect(changedLine(cart, { ...cart, lines: [{ ...line, quantity: 2 }] })).toMatchObject({
      previousQuantity: 1,
    });
    expect(changedLine(cart, cart)).toBeNull();
  });
});

describe('scanner screen', () => {
  const mount = async (setup: Awaited<ReturnType<typeof withVisit>> | ReturnType<typeof testServices>) => {
    const view = document.createElement('at-scanner') as ScannerView;
    const context: ViewContext = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services: setup.services,
      navigate: vi.fn(() => Promise.resolve()),
    };
    view.context = context;
    document.body.replaceChildren(view);
    return view;
  };

  const stage = (view: HTMLElement) => view.querySelector<HTMLElement>('.scanner__stage');

  it('announces the store the buyer just entered, so the jump from the QR is not disorienting (#341)', async () => {
    const setup = await withVisit();
    const view = await mount(setup);

    await vi.waitFor(() =>
      expect(view.querySelector('[role="status"]')?.textContent).toBe(copy.arrived('Súper Al Tiro Demo')),
    );
  });

  it('starts the camera, adds what it reads with undo, and updates the dock', async () => {
    const setup = await withVisit();
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));
    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
    expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(0));

    setup.scanner.read(MILK);
    await vi.waitFor(() =>
      expect(view.querySelector('.scanner__card .at-row__title')?.textContent).toBe('Leche entera 1 L'),
    );
    expect(view.querySelector('.scanner__card .at-row__meta')?.textContent).toBe('$26.50');
    await vi.waitFor(() =>
      expect(view.querySelector('[role="status"]')?.textContent).toBe(
        copy.added.announce('Leche entera 1 L', '$26.50'),
      ),
    );
    expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(1));
    expect(view.querySelector('.at-dock at-price')?.getAttribute('centavos')).toBe('2650');
    // Visual confirmation of the add (the only cue on iOS, which has no Vibration API).
    expect(view.querySelector('.scanner__card')?.getAttribute('data-confirmed')).toBe('true');

    view.querySelector<HTMLButtonElement>('.scanner__undo')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(0)),
    );
    expect(view.querySelector('.scanner__card .at-row__title')?.textContent).toBe(
      copy.added.undone('Leche entera 1 L'),
    );
  });

  it('explains why it could not undo, announces it and points to the cart', async () => {
    const setup = await withVisit();
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));
    setup.scanner.read(MILK);
    await vi.waitFor(() => expect(view.querySelector('.scanner__undo')).not.toBeNull());

    // The tap no longer fails silently: offline, the sheet explains the item stays in the cart.
    setup.connectivity.set(false);
    view.querySelector<HTMLButtonElement>('.scanner__undo')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector('dialog[open] .at-error__heading')?.textContent).toBe(
        copy.problems.undo.title,
      ),
    );
    expect(view.querySelector('dialog[open] a')?.getAttribute('href')).toBe(PATHS.cart);
    await vi.waitFor(() =>
      expect(view.querySelector('[role="status"]')?.textContent).toContain(copy.problems.undo.title),
    );
    // Nothing was removed from the cart behind the shopper's back.
    expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(1));
  });

  it('routes a rejected undo through the same problem sheet', async () => {
    const setup = await withVisit();
    vi.spyOn(setup.api, 'removeItem').mockResolvedValue({
      ok: false,
      error: 'cart-locked',
      status: 409,
    });
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));
    setup.scanner.read(MILK);
    await vi.waitFor(() => expect(view.querySelector('.scanner__undo')).not.toBeNull());

    view.querySelector<HTMLButtonElement>('.scanner__undo')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector('dialog[open] .at-error__heading')?.textContent).toBe(
        copy.problems.undo.title,
      ),
    );
    expect(view.querySelector('dialog[open] a')?.getAttribute('href')).toBe(PATHS.cart);
  });

  it('counts a product once while the camera keeps seeing it, and again after it leaves', async () => {
    const setup = await withVisit();
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));

    setup.scanner.read(MILK);
    await vi.waitFor(() =>
      expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(1)),
    );

    // Holding the phone over the code for a while must not add it again.
    for (let i = 0; i < 5; i += 1) setup.scanner.read(MILK);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(1));

    // It leaves the camera for longer than the release window, then comes back.
    setup.scanner.clear();
    await new Promise((resolve) => setTimeout(resolve, CODE_RELEASE_MS + 80));
    setup.scanner.clear();
    setup.scanner.read(MILK);
    await vi.waitFor(() =>
      expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(2)),
    );
  });

  it('turns the torch on and off when the camera has one', async () => {
    const setup = await withVisit();
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));
    const torch = view.querySelector<HTMLButtonElement>('.scanner__torch');
    expect(torch?.hidden).toBe(false);
    torch?.click();
    await vi.waitFor(() => expect(torch?.getAttribute('aria-pressed')).toBe('true'));
    expect(setup.scanner.torchOn).toBe(true);
  });

  it('explains an unknown product in a sheet and does not read behind it', async () => {
    const setup = await withVisit();
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));
    setup.scanner.read(UNKNOWN);
    await vi.waitFor(() =>
      expect(view.querySelector('dialog[open] .at-error__heading')?.textContent).toBe(
        copy.problems.notFound.title,
      ),
    );
    setup.scanner.read(MILK); // ignored while the sheet is open
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(0));
  });

  it('offers typing the code when there is no camera, and validates what is typed', async () => {
    const setup = await withVisit(true, 'denied');
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('denied'));
    expect(view.querySelector('.scanner__camera-message .at-error__heading')?.textContent).toBe(
      copy.camera.denied.title,
    );

    view.querySelector<HTMLButtonElement>('.scanner__camera-message .at-error__actions button')?.click();
    const input = view.querySelector<HTMLInputElement>('#scanner-manual-code');
    const form = view.querySelector<HTMLFormElement>('.scanner__manual');
    const error = () => view.querySelector('.scanner__field-error')?.textContent;
    if (!input || !form) throw new Error('missing form');
    expect(input.inputMode).toBe('numeric');

    input.value = '12 34';
    input.dispatchEvent(new Event('input'));
    expect(input.value).toBe('1234');
    form.requestSubmit();
    await vi.waitFor(() => expect(error()).toBe(copy.manual.tooShort));
    expect(input.getAttribute('aria-invalid')).toBe('true');

    input.value = '7501055901420'; // wrong check digit
    form.requestSubmit();
    await vi.waitFor(() => expect(error()).toBe(copy.manual.invalid));

    input.value = MILK;
    input.dispatchEvent(new Event('input'));
    form.requestSubmit();
    await vi.waitFor(() =>
      expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(1)),
    );
  });

  it('says when a scan is kept for later without signal', async () => {
    const setup = await withVisit(false);
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));
    setup.scanner.read(MILK);
    await vi.waitFor(() =>
      expect(view.querySelector('.scanner__card .at-row__title')?.textContent).toBe(copy.queued.title),
    );
    expect(view.querySelector('.scanner__card .at-row__meta')?.textContent).toBe(copy.queued.body(1));
  });

  it('offers to retry a camera that did not respond, and sends expired visits to the door', async () => {
    const setup = await withVisit(true, 'unavailable');
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('unavailable'));
    expect(view.querySelectorAll('.scanner__camera-message .at-error__actions button')).toHaveLength(2);

    const expired = await withVisit();
    const screen = await mount(expired);
    await vi.waitFor(() => expect(stage(screen)?.dataset['camera']).toBe('live'));
    expired.store.write('session', {
      ...expired.services.session.load(),
      expiresAt: '2000-01-01T00:00:00.000Z',
    });
    // The visit vanished on the device; the next scan is answered as expired.
    expired.scanner.read(MILK);
    await vi.waitFor(() =>
      expect(screen.querySelector('dialog[open] .at-error__heading')?.textContent).toBe(
        copy.problems.expired.title,
      ),
    );
    expect(screen.querySelector('dialog[open] a')?.getAttribute('href')).toBe(PATHS.home);
  });

  it('answers a paid visit with the receipt and a new purchase (#292)', async () => {
    const setup = await withVisit();
    await setup.api.scanItem(setup.sessionId, MILK);
    await setup.api.createCheckout(setup.sessionId, { kind: 'push', phone: '5512345678' });
    setup.api.settle(setup.sessionId, 'paid');
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));

    setup.scanner.read(MILK);

    await vi.waitFor(() =>
      expect(view.querySelector('dialog[open] .at-error__heading')?.textContent).toBe(
        copy.problems.paid.title,
      ),
    );
    const dialog = view.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain(copy.problems.paid.body);
    expect(dialog?.querySelector(`a[href="${PATHS.receipt}"]`)?.textContent).toBe(copy.problems.paid.action);
    expect(dialog?.querySelector(`a[href="${PATHS.storeEntry('demo')}"]`)?.textContent).toBe(
      copy.problems.paid.startOver,
    );
    expect(setup.services.session.load()?.sessionId).toBe(setup.sessionId);
  });

  it('pauses reading while a sheet covers the camera and resumes when it closes', async () => {
    const setup = await withVisit();
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));

    view.querySelector<HTMLButtonElement>('.scanner__manual-button')?.click();
    await vi.waitFor(() => expect(setup.scanner.paused).toBe(true));
    setup.scanner.read(MILK);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(0));

    view.querySelector('.scanner__manual')?.closest('dialog')?.close();
    await vi.waitFor(() => expect(setup.scanner.paused).toBe(false));
    setup.scanner.read(MILK);
    await vi.waitFor(() =>
      expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(1)),
    );
  });

  it('pauses reading while the window is not focused and resumes on focus', async () => {
    const setup = await withVisit();
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));

    window.dispatchEvent(new Event('blur'));
    await vi.waitFor(() => expect(setup.scanner.paused).toBe(true));
    setup.scanner.read(MILK);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(0));

    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(setup.scanner.paused).toBe(false));
    setup.scanner.read(MILK);
    await vi.waitFor(() =>
      expect(view.querySelector('.at-dock__count')?.textContent).toBe(copy.dock.items(1)),
    );
  });

  it('waits for the layout to settle after the phone turns before reading again', async () => {
    const setup = await withVisit();
    const view = await mount(setup);
    await vi.waitFor(() => expect(stage(view)?.dataset['camera']).toBe('live'));

    // happy-dom has no ScreenOrientation: the view takes the legacy event path.
    window.dispatchEvent(new Event('orientationchange'));
    await vi.waitFor(() => expect(setup.scanner.paused).toBe(true));

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(setup.scanner.paused).toBe(false);
  });

  it('stops the camera when the screen goes away', async () => {
    const setup = await withVisit();
    const view = await mount(setup);
    await vi.waitFor(() => expect(setup.scanner.running).toBe(true));
    view.remove();
    expect(setup.scanner.running).toBe(false);
  });

  it('asks to enter the store first when there is no visit', async () => {
    const view = await mount(testServices());
    expect(view.querySelector('h1')?.textContent).toBe(copy.noSession.title);
    expect(view.querySelector('a')?.getAttribute('href')).toBe(PATHS.home);
  });

  it('is registered at the address other screens link to', async () => {
    expect(compileRoute(scannerFeature.path).match(PATHS.scanner)).toEqual({});
    expect(scannerFeature.title(esMX)).toBe(copy.title);
    expect(await scannerFeature.load()).toBe('at-scanner');
  });
});
