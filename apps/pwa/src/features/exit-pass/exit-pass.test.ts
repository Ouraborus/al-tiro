import type { ReceiptDto } from '@al-tiro/contracts';
import { BARCODES } from '@al-tiro/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { exitPassFeature } from './index';
import { renderQrSvg } from '../../ui';
import { formatClock, nextQrDelay, stateForError, stateForReceipt } from './exit-pass-state';
import { ExitPassView } from './exit-pass-view';
import { ScreenWakeLock } from './exit-pass-wake-lock';
import { ExitPassService } from './exit-pass.service';

defineElements();
if (!customElements.get('at-exit-pass')) customElements.define('at-exit-pass', ExitPassView);

const copy = esMX.exitPass;

/** A visit that has paid for one milk ($26.50), as the payment screen leaves it. */
const paidVisit = async ({ pay = true } = {}) => {
  const setup = testServices(true, 'granted');
  const session = await setup.api.startSession('demo');
  if (!session.ok) throw new Error(session.error);
  setup.services.session.save(session.value, 'demo');
  await setup.api.scanItem(session.value.sessionId, BARCODES.ean13);
  await setup.api.createCheckout(session.value.sessionId, { kind: 'push', phone: '5512345678' });
  // The checkout screen records that this visit started a payment (#259).
  setup.services.session.markPaymentRequested();
  if (pay) setup.api.settle(session.value.sessionId, 'paid');
  return { ...setup, sessionId: session.value.sessionId };
};

const receipt: ReceiptDto = {
  id: 'r1',
  storeId: 'store-demo',
  lines: [],
  totalCentavos: 100,
  // The in-memory deployment never discounts (#330); discount screens are tested explicitly.
  subtotalCentavos: 100,
  discounts: [],
  paidAt: '2026-12-01T18:00:00.000Z',
  paymentReference: null,
  issuedAt: '2026-12-01T18:00:00.000Z',
  expiresAt: '2026-12-01T20:00:00.000Z',
  simulated: false,
};

/** A receipt whose exit window the test controls, relative to the (possibly faked) clock. */
const receiptExpiringIn = (ms: number, overrides: Partial<ReceiptDto> = {}): ReceiptDto => ({
  id: 'r-pass',
  storeId: 'store-demo',
  lines: [],
  totalCentavos: 2_650,
  subtotalCentavos: 2_650,
  discounts: [],
  paidAt: new Date().toISOString(),
  paymentReference: null,
  issuedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + ms).toISOString(),
  simulated: false,
  ...overrides,
});

describe('exit pass state', () => {
  it('shows the receipt while valid, and says when it is past its exit window', () => {
    expect(stateForReceipt(receipt, new Date('2026-12-01T19:00:00Z')).kind).toBe('ready');
    expect(stateForReceipt(receipt, new Date('2026-12-01T20:00:00Z')).kind).toBe('expired');
    expect(stateForError('receipt-not-ready')).toEqual({ kind: 'not-ready' });
    expect(stateForError('session-not-found')).toEqual({ kind: 'no-session' });
    expect(stateForError('network-unavailable')).toEqual({
      kind: 'failure',
      error: expect.objectContaining({ kind: 'offline', code: 'network-unavailable' }),
    });
    expect(stateForError('internal-error', 500)).toEqual({
      kind: 'failure',
      error: expect.objectContaining({ kind: 'bug', code: 'internal-error', status: 500 }),
    });
  });

  it('fetches the next code at its refresh time, within sane bounds', () => {
    const now = Date.parse('2026-12-01T18:00:00.000Z');
    expect(nextQrDelay('2026-12-01T18:00:10.000Z', now)).toBe(10_150);
    expect(nextQrDelay('2026-12-01T17:59:00.000Z', now)).toBe(1_000);
    expect(nextQrDelay('2026-12-01T19:00:00.000Z', now)).toBe(15_000);
    expect(formatClock(new Date(2026, 11, 1, 19, 4, 5))).toBe('19:04:05');
  });

  it('draws a scannable QR as one crisp SVG path with an accessible name', () => {
    const svg = renderQrSvg('AT1.payload.signature', 'Código QR');
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('Código QR');
    expect(svg.getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/);
    expect(svg.querySelector('path')?.getAttribute('d')).toMatch(/^M\d+ \d+h1v1h-1z/);
    expect(renderQrSvg('a', 'x').querySelector('path')?.getAttribute('d')).not.toBe(
      svg.querySelector('path')?.getAttribute('d'),
    );
  });
});

describe('screen wake lock', () => {
  it('keeps the screen on while wanted and releases it on leave', async () => {
    const release = vi.fn(() => Promise.resolve());
    const request = vi.fn(() => Promise.resolve({ release }));
    const lock = new ScreenWakeLock({ wakeLock: { request } } as unknown as Navigator);
    await lock.acquire();
    await lock.acquire(); // already held
    expect(request).toHaveBeenCalledTimes(1);
    lock.forget(); // the browser dropped it (page hidden)
    await lock.acquire();
    expect(request).toHaveBeenCalledTimes(2);
    lock.release();
    expect(release).toHaveBeenCalled();
    await new ScreenWakeLock({} as Navigator).acquire(); // unsupported: no error
    const refused = new ScreenWakeLock({
      wakeLock: { request: () => Promise.reject(new Error('no')) },
    } as never);
    await expect(refused.acquire()).resolves.toBeUndefined();
  });
});

describe('exit pass service', () => {
  it('loads the paid receipt and its current code; nothing before the payment is confirmed', async () => {
    const paid = await paidVisit();
    const service = new ExitPassService(paid.services);
    expect(await service.load()).toMatchObject({ kind: 'ready', receipt: { totalCentavos: 2_650 } });
    expect(await service.qr()).toMatchObject({
      ok: true,
      value: { token: expect.stringMatching(/^AT1\./) },
    });

    const waiting = await paidVisit({ pay: false });
    expect(await new ExitPassService(waiting.services).load()).toEqual({ kind: 'not-ready' });
    expect(await new ExitPassService(waiting.services).qr()).toMatchObject({
      ok: false,
      error: 'receipt-not-ready',
    });
    expect(await new ExitPassService(testServices().services).load()).toEqual({ kind: 'no-session' });

    const later = new ExitPassService(paid.services, () => new Date(Date.now() + 3 * 3_600_000));
    expect(await later.load()).toMatchObject({ kind: 'expired' });
  });

  it('does not probe for a receipt before a payment was requested', async () => {
    const setup = testServices(true, 'granted');
    const started = await setup.api.startSession('demo');
    if (!started.ok) throw new Error(started.error);
    setup.services.session.save(started.value, 'demo');
    const getReceipt = vi.spyOn(setup.api, 'getReceipt');
    expect(await new ExitPassService(setup.services).load()).toEqual({ kind: 'not-ready' });
    expect(getReceipt).not.toHaveBeenCalled();
  });

  it('forgets the scan queue of a visit whose receipt exists (the visit is over)', async () => {
    const paid = await paidVisit();
    paid.connectivity.set(false);
    await paid.services.scans.scan(paid.sessionId, BARCODES.ean8);
    expect(paid.services.scans.pending(paid.sessionId)).toBe(1);
    paid.connectivity.set(true);

    expect(await new ExitPassService(paid.services).load()).toMatchObject({ kind: 'ready' });

    expect(paid.services.scans.pending(paid.sessionId)).toBe(0);
  });

  it('keeps the receipt when a scan answers that the visit is paid (#292)', async () => {
    const paid = await paidVisit();
    const outcome = await paid.services.scans.scan(paid.sessionId, BARCODES.ean13);

    // A paid visit is completed, not gone: the scan is refused for good but nothing is wiped.
    expect(outcome).toMatchObject({ status: 'rejected', rejection: { code: 'visit-completed' } });
    expect(paid.services.session.load()?.sessionId).toBe(paid.sessionId);
    // The session id is the receipt's only credential: it must still open the exit pass.
    expect(await new ExitPassService(paid.services).load()).toMatchObject({ kind: 'ready' });
    expect(await new ExitPassService(paid.services).qr()).toMatchObject({
      ok: true,
      value: { token: expect.stringMatching(/^AT1\./) },
    });
  });

  it('keeps the last receipt reachable after a new visit starts (#292)', async () => {
    const paid = await paidVisit();
    expect(await new ExitPassService(paid.services).load()).toMatchObject({ kind: 'ready' });

    // A new visit replaces the stored one; the paid visit's receipt survives it.
    const next = await paid.api.startSession('demo');
    if (!next.ok) throw new Error(next.error);
    paid.services.session.save(next.value, 'demo');

    expect(await new ExitPassService(paid.services).load()).toMatchObject({
      kind: 'ready',
      receipt: { totalCentavos: 2_650 },
    });
  });
});

describe('exit pass screen', () => {
  afterEach(() => vi.useRealTimers());

  const mount = (services: ReturnType<typeof testServices>['services']) => {
    const view = document.createElement('at-exit-pass') as ExitPassView;
    const context: ViewContext = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services,
      navigate: vi.fn(),
    };
    view.context = context;
    document.body.replaceChildren(view);
    return view;
  };
  const h1 = (view: HTMLElement) => view.querySelector('h1')?.textContent;

  it('celebrates, shows the live QR and replaces it when the code rotates', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const paid = await paidVisit();
    const view = mount(paid.services);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.celebrate));
    expect(document.activeElement).toBe(view.querySelector('h1'));
    await vi.waitFor(() => expect(view.querySelector('.exit-pass__qr')).not.toBeNull());
    expect(view.querySelector('.exit-pass__qr')?.getAttribute('aria-label')).toBe(copy.qrLabel('$26.50'));
    expect(view.querySelector('.exit-pass__card at-price')?.getAttribute('centavos')).toBe('2650');
    expect(view.querySelector('.exit-pass__lines-toggle')?.textContent).toBe(copy.showItems(1));
    expect([...view.querySelectorAll('.exit-pass__fact dt')].map((n) => n.textContent)).toEqual([
      copy.facts.paid,
      copy.facts.reference,
      copy.facts.validUntil,
    ]);

    const first = view.querySelector<HTMLElement>('.exit-pass__qr-slot')?.dataset['token'];
    const clock = view.querySelector('.exit-pass__clock')?.textContent;
    await vi.advanceTimersByTimeAsync(16_000);
    await vi.waitFor(() =>
      expect(view.querySelector<HTMLElement>('.exit-pass__qr-slot')?.dataset['token']).not.toBe(first),
    );
    expect(view.querySelector('.exit-pass__clock')?.textContent).not.toBe(clock);
  });


  it('marks a simulated purchase with the copy that says no money moved (#397)', async () => {
    const paid = await paidVisit();
    const simulated: ReceiptDto = { ...receiptExpiringIn(30 * 60_000), simulated: true };
    vi.spyOn(paid.api, 'getReceipt').mockResolvedValue({ ok: true, value: simulated, status: 200 });
    const view = mount(paid.services);

    await vi.waitFor(() => expect(view.dataset['state']).toBe('ready'));
    expect(view.querySelector('.exit-pass__simulated')?.textContent).toBe(copy.simulated.badge);
    expect(view.querySelector('.exit-pass__simulated-body')?.textContent).toBe(copy.simulated.body);
  });
  it('shows why the receipt is for MXN 0.01: subtotal, demo discount and amount paid', async () => {
    const paid = await paidVisit();
    const discounted: ReceiptDto = {
      ...receiptExpiringIn(30 * 60_000),
      totalCentavos: 1,
      subtotalCentavos: 8_650,
      discounts: [{ code: 'demo', amountCentavos: 8_649 }],
    };
    vi.spyOn(paid.api, 'getReceipt').mockResolvedValue({ ok: true, value: discounted, status: 200 });
    const view = mount(paid.services);

    await vi.waitFor(() => expect(view.dataset['state']).toBe('ready'));
    expect(view.querySelector('.exit-pass__qr')?.getAttribute('aria-label')).toBe(copy.qrLabel('$0.01'));
    expect(view.querySelector('.exit-pass__card at-price')?.getAttribute('centavos')).toBe('1');
    const terms = [...view.querySelectorAll('.exit-pass__summary .at-price-summary dt')].map(
      (node) => node.textContent,
    );
    expect(terms).toEqual(['Subtotal', 'Descuento de demostración', 'Pagado']);
    expect(view.querySelector('.exit-pass__summary .at-price-summary__discount')?.textContent).toBe(
      '−$86.49',
    );
  });

  it('renders no summary on a normal, undiscounted receipt', async () => {
    const paid = await paidVisit();
    const view = mount(paid.services);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.celebrate));
    expect(view.querySelector('.at-price-summary')).toBeNull();
  });

  it('says the receipt appears once the payment is confirmed', async () => {
    const view = mount((await paidVisit({ pay: false })).services);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.notReady.title));
    expect(view.querySelector('a')?.getAttribute('href')).toBe(PATHS.checkout);
    expect(view.querySelector('.exit-pass__qr')).toBeNull();
  });

  it('shows the offline note and refreshes the code when the signal returns', async () => {
    const paid = await paidVisit();
    const qr = vi.spyOn(paid.api, 'getReceiptQr');
    const view = mount(paid.services);
    await vi.waitFor(() => expect(view.querySelector('.exit-pass__qr')).not.toBeNull());
    const note = view.querySelector<HTMLElement>('.exit-pass__note--offline');
    paid.services.bus.emit('connectivity-changed', { online: false });
    expect(note?.hidden).toBe(false);
    const calls = qr.mock.calls.length;
    paid.services.bus.emit('connectivity-changed', { online: true });
    expect(note?.hidden).toBe(true);
    await vi.waitFor(() => expect(qr.mock.calls.length).toBeGreaterThan(calls));
  });

  it('says when the receipt could not be read and retries, without blaming the connection', async () => {
    const paid = await paidVisit();
    const getReceipt = vi.spyOn(paid.api, 'getReceipt').mockResolvedValueOnce({
      ok: false,
      error: 'network-unavailable',
      status: 0,
    });
    const view = mount(paid.services);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.errors.offline.title));
    // Offline is not a dead end: the state retries when the signal returns.
    expect(view.querySelector('at-error-state')?.getAttribute('retry-on-online')).not.toBeNull();
    view.querySelector<HTMLButtonElement>('at-error-state button')?.click();
    await vi.waitFor(() => expect(h1(view)).toBe(copy.celebrate));

    // A server failure is not a connection problem: it says so and offers the reference.
    getReceipt.mockResolvedValueOnce({ ok: false, error: 'internal-error', status: 500 });
    const failed = mount(paid.services);
    await vi.waitFor(() => expect(h1(failed)).toBe(copy.errors.unavailable.title));
    expect(failed.textContent).not.toContain(copy.errors.offline.body);
    expect(failed.textContent).toContain('Código de referencia: ALT-');
  });

  it('sends the shopper to the entry when the visit is gone', async () => {
    const none = mount(testServices().services);
    await vi.waitFor(() => expect(h1(none)).toBe(copy.noSession.title));
    expect(none.querySelector('at-error-state a')?.getAttribute('href')).toBe(PATHS.home);
  });

  it('switches a pass left open to expired when its exit window ends (#299)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const paid = await paidVisit();
    vi.spyOn(paid.api, 'getReceipt').mockResolvedValue({
      ok: true,
      value: receiptExpiringIn(3_000),
      status: 200,
    });
    const view = mount(paid.services);
    await vi.waitFor(() => expect(view.dataset['state']).toBe('ready'));
    expect(view.querySelector('.exit-pass__qr')).not.toBeNull();

    await vi.advanceTimersByTimeAsync(3_500);
    await vi.waitFor(() => expect(view.dataset['state']).toBe('expired'));
    expect(h1(view)).toBe(copy.expired.title);
    expect(view.querySelector('.exit-pass__qr')).toBeNull();
    expect(view.querySelector('.exit-pass__summary')).not.toBeNull();
  });

  it('re-reads the receipt when the shopper comes back after the window (#299)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const paid = await paidVisit();
    const getReceipt = vi.spyOn(paid.api, 'getReceipt').mockResolvedValue({
      ok: true,
      value: receiptExpiringIn(30 * 60_000),
      status: 200,
    });
    const view = mount(paid.services);
    await vi.waitFor(() => expect(view.dataset['state']).toBe('ready'));

    // The phone slept through the whole exit window: no timer ran, the wall clock moved on.
    vi.setSystemTime(Date.now() + 31 * 60_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(view.dataset['state']).toBe('expired'));
    expect(h1(view)).toBe(copy.expired.title);
    expect(getReceipt.mock.calls.length).toBeGreaterThan(1);
  });

  it('turns to expired when the code refresh answers receipt-expired (#299)', async () => {
    const paid = await paidVisit();
    vi.spyOn(paid.api, 'getReceiptQr').mockResolvedValue({
      ok: false,
      error: 'receipt-expired',
      status: 410,
    });
    const view = mount(paid.services);
    await vi.waitFor(() => expect(view.dataset['state']).toBe('expired'));
    expect(h1(view)).toBe(copy.expired.title);
  });

  it('prints weighed lines in kilograms, like the cart (#299)', async () => {
    const paid = await paidVisit();
    vi.spyOn(paid.api, 'getReceipt').mockResolvedValue({
      ok: true,
      value: receiptExpiringIn(30 * 60_000, {
        lines: [
          {
            kind: 'weighed',
            key: 'p-jitomate',
            productId: 'p-jitomate',
            name: 'Jitomate saladet',
            pricePerKgCentavos: 3_290,
            grams: 1_250,
            totalCentavos: 4_113,
          },
        ],
        totalCentavos: 4_113,
      }),
      status: 200,
    });
    const view = mount(paid.services);
    await vi.waitFor(() => expect(view.querySelector('.exit-pass__line-meta')?.textContent).toBe('1.25 kg'));
    expect(view.querySelector('.exit-pass__qr')?.getAttribute('aria-label')).toBe(copy.qrLabel('$41.13'));
  });

  it('is registered at the address the payment screen opens', async () => {
    expect(compileRoute(exitPassFeature.path).match(PATHS.receipt)).toEqual({});
    expect(exitPassFeature.title(esMX)).toBe(copy.title);
    expect(await exitPassFeature.load()).toBe('at-exit-pass');
  });
});
