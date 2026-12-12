import type { VerificationDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../../app/feature';
import { PATHS } from '../../../app/paths';
import { testServices, type TestServicesOptions } from '../../../app/test-support';
import { esMX } from '../../../i18n/es-MX';
import { InMemoryStaffApi } from '../../../services/api/in-memory-staff-api';
import { FakeQrScanner } from '../../../services/scanner/fake-qr-scanner';
import { defineElements } from '../../../ui';
import { formatVerifiedAt } from './verify-pass-state';
import { VerifyPassView } from './verify-pass-view';

defineElements();
if (!customElements.get('at-staff-verify-pass')) {
  customElements.define('at-staff-verify-pass', VerifyPassView);
}

const copy = esMX.staff.verify;

/** The receipt the fake staff API returns by default, with the exit decision overridden. */
const withCheck = (required: boolean): InMemoryStaffApi =>
  new InMemoryStaffApi({
    verification: (): VerificationDto => ({
      verdict: 'valid',
      receipt: {
        receiptId: 'r-demo',
        lines: [
          {
            kind: 'unit',
            key: 'p-leche',
            productId: 'p-leche',
            name: 'Leche entera 1 L',
            unitPriceCentavos: 2_650,
            quantity: 1,
            totalCentavos: 2_650,
          },
          {
            kind: 'unit',
            key: 'p-pan',
            productId: 'p-pan',
            name: 'Pan de caja',
            unitPriceCentavos: 4_200,
            quantity: 1,
            totalCentavos: 4_200,
          },
        ],
        storeName: 'Súper Al Tiro Demo',
        totalCentavos: 6_850,
        subtotalCentavos: 6_850,
        discounts: [],
        paidAt: '2026-12-01T12:01:00.000Z',
        paymentReference: 'SPEI-DEMO-1',
        verificationCount: 1,
        firstVerifiedAt: '2026-12-01T12:01:00.000Z',
        simulated: false,
      },
      check: { required, reason: 'spot-check' },
    }),
  });

/** The two-line receipt of a pass that was already scanned at another exit. */
const reusedReceipt = (
  overrides: Partial<NonNullable<VerificationDto['receipt']>> = {},
): NonNullable<VerificationDto['receipt']> => ({
  receiptId: 'r-demo',
  lines: [
    {
      kind: 'unit',
      key: 'p-leche',
      productId: 'p-leche',
      name: 'Leche entera 1 L',
      unitPriceCentavos: 2_650,
      quantity: 1,
      totalCentavos: 2_650,
    },
    {
      kind: 'unit',
      key: 'p-pan',
      productId: 'p-pan',
      name: 'Pan de caja',
      unitPriceCentavos: 4_200,
      quantity: 1,
      totalCentavos: 4_200,
    },
  ],
  storeName: 'Súper Al Tiro Demo',
  totalCentavos: 6_850,
  subtotalCentavos: 6_850,
  discounts: [],
  paidAt: '2026-12-01T12:01:00.000Z',
  paymentReference: 'SPEI-DEMO-1',
  verificationCount: 2,
  firstVerifiedAt: '2026-12-01T12:01:00.000Z',
  simulated: false,
  ...overrides,
});

/** A reused pass: genuine and paid, scanned before, with the receipt still returned to compare. */
const reusedPass = (receipt: VerificationDto['receipt'] = reusedReceipt()): InMemoryStaffApi =>
  new InMemoryStaffApi({
    verification: (): VerificationDto => ({ verdict: 'already-verified', receipt, check: null }),
  });

/** Signs staff in, then mounts the verify screen with the given scripts. */
const mount = (options: TestServicesOptions = {}, signedIn = true) => {
  const setup = testServices(true, 'granted', null, options);
  if (signedIn) {
    setup.services.staffSession.save({
      stores: [{ id: 'store-demo', name: 'Súper Al Tiro Demo' }],
    });
  }
  const navigate = vi.fn(() => Promise.resolve());
  const view = document.createElement('at-staff-verify-pass') as VerifyPassView;
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services: setup.services,
    navigate,
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, navigate, ...setup };
};

const panelTitle = (view: HTMLElement): string | null | undefined =>
  view.querySelector('.staff-verify__panel-title')?.textContent;
/** The heading of the shared error state used for camera and server failures. */
const errorTitle = (view: HTMLElement): string | null | undefined =>
  view.querySelector('at-error-state .at-error__heading')?.textContent;

/** The scripted camera of the test services, which must be the default fake. */
const camera = (fakeQr: unknown) => {
  if (!fakeQr || typeof (fakeQr as { read?: unknown }).read !== 'function') {
    throw new Error('the test needs the fake QR scanner');
  }
  return fakeQr as FakeQrScanner;
};

describe('staff verify screen', () => {
  it('sends staff to sign in when the account session is gone', async () => {
    const { view } = mount({ staffApi: new InMemoryStaffApi({ meFail: 'unauthorized' }) }, false);
    const login = `${PATHS.access}?motivo=sesion&volver=${encodeURIComponent(PATHS.staff)}`;

    await vi.waitFor(() => expect(errorTitle(view)).toBe(copy.sessionLost.title));
    // Never `/staff`: its sessionStorage hint would send the reviewer straight back here (#304).
    expect(view.querySelector('at-error-state a')?.getAttribute('href')).toBe(login);
    expect(view.querySelector('video')).toBeNull();
  });

  it('opened directly, reads the stores from the account and starts scanning (#388)', async () => {
    const { view, services, fakeQr } = mount({}, false);

    await vi.waitFor(() => expect(camera(fakeQr).starts).toBe(1));
    expect(services.staffSession.load()?.stores.length).toBeGreaterThan(0);
    expect(errorTitle(view)).toBeUndefined();
  });

  it('opened directly while offline, offers a retry instead of signing staff out (#388)', async () => {
    const staffApi = new InMemoryStaffApi({ meFail: 'network-unavailable' });
    const { view, fakeQr } = mount({ staffApi }, false);

    await vi.waitFor(() => expect(errorTitle(view)).toBeTruthy());
    expect(errorTitle(view)).not.toBe(copy.sessionLost.title);
    expect(camera(fakeQr).starts).toBe(0);
  });

  it('hides the scanner when the account has no store to verify (#339)', async () => {
    const setup = testServices(true, 'granted');
    setup.services.staffSession.save({ stores: [] });
    const view = document.createElement('at-staff-verify-pass') as VerifyPassView;
    view.context = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services: setup.services,
      navigate: vi.fn(() => Promise.resolve()),
    };
    document.body.replaceChildren(view);

    await vi.waitFor(() =>
      expect(view.querySelector('.staff-verify__panel-body')?.textContent).toContain(
        esMX.staff.home.noStores.body,
      ),
    );
    // Nothing to verify without a store, so the camera is never requested.
    expect(setup.fakeQr?.starts ?? 0).toBe(0);
    expect(view.querySelector('video')).toBeNull();
  });

  it('clears the stale session and sends a revoked reviewer to the login', async () => {
    const { view, fakeQr, services } = mount({
      staffApi: new InMemoryStaffApi({ verifyFail: 'unauthorized' }),
    });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(errorTitle(view)).toBe(copy.sessionLost.title));
    expect(services.staffSession.load()).toBeNull();
    expect(services.merchantSession.load()).toBeNull();
    expect(view.querySelector('at-error-state a')?.getAttribute('href')).toBe(
      `${PATHS.access}?motivo=sesion&volver=${encodeURIComponent(PATHS.staff)}`,
    );
  });

  it('scans a genuine pass and asks for the quick check the policy chose', async () => {
    const { view, fakeQr } = mount({ staffApi: withCheck(true) });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    expect(view.querySelector('.staff-verify__status')?.textContent).toBe(copy.scanning);

    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.check.title));
    expect(view.querySelectorAll('.at-receipt-lines__item')).toHaveLength(2);
    expect(view.querySelector('.staff-verify__paid')?.textContent).toBe(copy.check.paid('$68.50'));
    expect(qr.running).toBe(false);
  });


  it('marks a simulated pass so staff never read it as a real charge (#397)', async () => {
    const staffApi = new InMemoryStaffApi({
      verification: (): VerificationDto => ({
        verdict: 'valid',
        receipt: {
          receiptId: 'r-sim',
          storeName: 'Súper Al Tiro Demo',
          lines: [
            {
              kind: 'unit',
              key: 'p-leche',
              productId: 'p-leche',
              name: 'Leche entera 1 L',
              unitPriceCentavos: 2_650,
              quantity: 1,
              totalCentavos: 2_650,
            },
          ],
          totalCentavos: 2_650,
          subtotalCentavos: 2_650,
          discounts: [],
          paidAt: '2026-12-01T12:01:00.000Z',
          paymentReference: null,
          verificationCount: 1,
          firstVerifiedAt: '2026-12-01T12:02:00.000Z',
          simulated: true,
        },
        check: null,
      }),
    });
    const { view, fakeQr } = mount({ staffApi });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.pass.title));
    const simulated = view.querySelector('.staff-verify__fact--simulated');
    expect(simulated?.textContent).toContain(copy.facts.simulated);
    expect(simulated?.textContent).toContain(copy.facts.simulatedHelp);
  });
  it('shows the demo discount in the quick check: the bag is worth more than the shopper paid (#330)', async () => {
    const staffApi = new InMemoryStaffApi({
      verification: (): VerificationDto => ({
        verdict: 'valid',
        receipt: {
          receiptId: 'r-demo',
          storeName: 'Súper Al Tiro Demo',
          lines: [
            {
              kind: 'unit',
              key: 'p-leche',
              productId: 'p-leche',
              name: 'Leche entera 1 L',
              unitPriceCentavos: 2_650,
              quantity: 1,
              totalCentavos: 2_650,
            },
            {
              kind: 'unit',
              key: 'p-pan',
              productId: 'p-pan',
              name: 'Pan de caja',
              unitPriceCentavos: 4_200,
              quantity: 1,
              totalCentavos: 4_200,
            },
          ],
          totalCentavos: 1,
          subtotalCentavos: 6_850,
          discounts: [{ code: 'demo', amountCentavos: 6_849 }],
          paidAt: '2026-12-01T12:01:00.000Z',
          paymentReference: 'SPEI-DEMO-1',
          verificationCount: 1,
          firstVerifiedAt: '2026-12-01T12:01:00.000Z',
          simulated: false,
        },
        check: { required: true, reason: 'spot-check' },
      }),
    });
    const { view, fakeQr } = mount({ staffApi });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.check.title));
    const terms = [...view.querySelectorAll('.at-price-summary dt')].map((node) => node.textContent);
    expect(terms).toEqual(['Subtotal', 'Descuento de demostración', 'Pagado']);
    expect(view.querySelector('.at-price-summary__discount')?.textContent).toBe('−$68.49');
    // The old "Pagado $68.50" line would contradict the receipt: the summary carries the paid amount.
    expect(view.querySelector('.staff-verify__paid')).toBeNull();
  });

  it('turns the quick check into a pass once the count matches', async () => {
    const { view, fakeQr } = mount({ staffApi: withCheck(true) });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');
    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.check.title));

    view.querySelector<HTMLButtonElement>('.at-button--primary')?.click();

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.pass.title));
    expect(document.activeElement).toBe(view.querySelector('h2'));
  });

  it('lets the shopper go straight through when the policy clears the basket', async () => {
    const { view, fakeQr } = mount({ staffApi: withCheck(false) });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.pass.title));
    expect(view.querySelector('.staff-verify__panel--check')).toBeNull();
  });

  it('records what the count found, so the store can tune its own rate', async () => {
    const { view, fakeQr, staffRecorder } = mount();
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');
    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.check.title));

    view.querySelector<HTMLButtonElement>('.at-button--primary')?.click();

    await vi.waitFor(() => expect(staffRecorder?.checkOutcomes).toEqual(['r-demo:matched']));
    expect(panelTitle(view)).toBe(copy.pass.title);
  });

  it('records a mismatch when the bag does not match', async () => {
    const { view, fakeQr, staffRecorder } = mount();
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');
    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.check.title));

    view.querySelectorAll<HTMLButtonElement>('.at-button')[1]?.click();

    await vi.waitFor(() => expect(staffRecorder?.checkOutcomes).toEqual(['r-demo:mismatch']));
    expect(view.textContent).toContain(copy.check.mismatchHelp);
  });

  it('shows the receipt store on the verdict, so the door sees whose pass it is (#339)', async () => {
    const { view, fakeQr } = mount({ staffApi: withCheck(true) });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.check.title));
    expect(view.querySelector('.staff-verify__store')?.textContent).toBe('Súper Al Tiro Demo');

    // The plain pass keeps it too: whichever verdict, the store is never a guess.
    view.querySelector<HTMLButtonElement>('.at-button--primary')?.click();
    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.pass.title));
    expect(view.querySelector('.staff-verify__store')?.textContent).toBe('Súper Al Tiro Demo');
  });

  it('says a receipt from a store the account does not serve is not theirs (#339)', async () => {
    const otherStore: VerificationDto = {
      verdict: 'other-store',
      receipt: null,
      check: null,
    } as VerificationDto;
    const { view, fakeQr } = mount({ staffApi: new InMemoryStaffApi({ verification: otherStore }) });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.other-store-token');

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.verdicts['other-store'].title));
    expect(view.textContent).toContain('Este comprobante es de una tienda que no tienes asignada.');
  });

  describe('a reused pass', () => {
    const warning = copy.verdicts['already-verified'];
    const firstScan = reusedReceipt().firstVerifiedAt ?? '';

    it('warns it was scanned before and shows the same quick check as a required valid receipt', async () => {
      const { view, fakeQr } = mount({ staffApi: reusedPass() });
      const qr = camera(fakeQr);
      await vi.waitFor(() => expect(qr.running).toBe(true));
      qr.read('AT1.signed-token');

      await vi.waitFor(() => expect(panelTitle(view)).toBe(warning.title));
      // The first-scan time is in the warning, so staff know when the pass was used before.
      expect(view.textContent).toContain(warning.reusedBody(formatVerifiedAt(firstScan)));
      // The heading that carries the state is focused, the way every other verdict is announced.
      expect(document.activeElement).toBe(view.querySelector('.staff-verify__panel-title'));
      // The quick check is the one a valid receipt gets: both lines, the total and both actions.
      expect(view.querySelectorAll('.at-receipt-lines__item')).toHaveLength(2);
      expect(view.textContent).toContain(copy.check.paid('$68.50'));
      expect(
        [...view.querySelectorAll('.staff-verify__panel-title')].map((title) => title.textContent),
      ).toEqual([warning.title, copy.check.title]);
      expect(view.querySelector('.at-button--primary')?.textContent).toBe(copy.check.allGood);
      expect(view.querySelector('.at-button--secondary')?.textContent).toBe(copy.check.mismatch);
    });

    it('records a match when the bag matches the reused pass', async () => {
      const { view, fakeQr, staffRecorder } = mount({ staffApi: reusedPass() });
      const qr = camera(fakeQr);
      await vi.waitFor(() => expect(qr.running).toBe(true));
      qr.read('AT1.signed-token');
      await vi.waitFor(() => expect(panelTitle(view)).toBe(warning.title));

      view.querySelector<HTMLButtonElement>('.at-button--primary')?.click();

      await vi.waitFor(() => expect(staffRecorder?.checkOutcomes).toEqual(['r-demo:matched']));
      expect(panelTitle(view)).toBe(copy.pass.title);
    });

    it('records the difference when the bag does not match the reused pass', async () => {
      const { view, fakeQr, staffRecorder } = mount({ staffApi: reusedPass() });
      const qr = camera(fakeQr);
      await vi.waitFor(() => expect(qr.running).toBe(true));
      qr.read('AT1.signed-token');
      await vi.waitFor(() => expect(panelTitle(view)).toBe(warning.title));

      view.querySelector<HTMLButtonElement>('.at-button--secondary')?.click();

      await vi.waitFor(() => expect(staffRecorder?.checkOutcomes).toEqual(['r-demo:mismatch']));
      expect(view.textContent).toContain(copy.check.mismatchHelp);
    });

    it('keeps the plain warning when the API sends no receipt to compare', async () => {
      const { view, fakeQr } = mount({ staffApi: reusedPass(null) });
      const qr = camera(fakeQr);
      await vi.waitFor(() => expect(qr.running).toBe(true));
      qr.read('AT1.signed-token');

      await vi.waitFor(() => expect(panelTitle(view)).toBe(warning.title));
      expect(view.querySelector('.at-receipt-lines')).toBeNull();
      expect(view.querySelectorAll('.staff-verify__panel')).toHaveLength(1);
      expect(view.textContent).toContain(warning.body);
      expect(view.querySelectorAll('.at-button')).toHaveLength(1);
    });
  });

  it('shows why a forged pass cannot be trusted, with no purchase details', async () => {
    const forged: VerificationDto = { verdict: 'forged', receipt: null, check: null } as VerificationDto;
    const { view, fakeQr } = mount({ staffApi: new InMemoryStaffApi({ verification: forged }) });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('not-a-real-token');

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.verdicts.forged.title));
    expect(view.querySelector('.at-receipt-lines__items')).toBeNull();
    expect(view.textContent).toContain(copy.verdicts.forged.body);
  });

  it('retries a lost verification with the same scanId instead of re-scanning (#298)', async () => {
    // The first request reached the server but its response never came back: staff tap retry.
    const staffApi = new InMemoryStaffApi({ verifyFailures: ['network-unavailable'] });
    const { view, fakeQr } = mount({ staffApi });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(errorTitle(view)).toBe(copy.errors.offline.title));
    const retry = [...view.querySelectorAll<HTMLButtonElement>('at-error-state button')].find(
      (button) => button.textContent === copy.errors.offline.action,
    );
    retry?.click();

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.check.title));
    expect(staffApi.verifyRequests).toHaveLength(2);
    expect(staffApi.verifyRequests[0]?.qrToken).toBe('AT1.signed-token');
    expect(staffApi.verifyRequests[1]?.qrToken).toBe('AT1.signed-token');
    // Same physical scan: the retry must carry the same idempotency key, so the server answers
    // the same verdict instead of a false "already scanned".
    expect(staffApi.verifyRequests[1]?.scanId).toBe(staffApi.verifyRequests[0]?.scanId);
    // The retry re-sends the request; it does not ask the staff member to scan again.
    expect(qr.running).toBe(false);
  });

  it('gives every new camera scan a new scanId (#298)', async () => {
    const staffApi = new InMemoryStaffApi();
    const { view, fakeQr } = mount({ staffApi });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.first-token');
    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.check.title));

    // Complete the check and scan another receipt: a different physical scan.
    view.querySelector<HTMLButtonElement>('.at-button--primary')?.click();
    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.pass.title));
    [...view.querySelectorAll<HTMLButtonElement>('.at-button')]
      .find((button) => button.textContent === copy.pass.action)
      ?.click();
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.second-token');
    await vi.waitFor(() => expect(staffApi.verifyRequests).toHaveLength(2));

    expect(staffApi.verifyRequests[1]?.scanId).not.toBe(staffApi.verifyRequests[0]?.scanId);
  });

  it('asks for the camera permission when it was denied', async () => {
    const setup = testServices(true, 'denied', null, { qr: new FakeQrScanner('denied') });
    setup.services.staffSession.save({
      stores: [{ id: 'store-demo', name: 'Súper Al Tiro Demo' }],
    });
    const view = document.createElement('at-staff-verify-pass') as VerifyPassView;
    view.context = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services: setup.services,
      navigate: vi.fn(() => Promise.resolve()),
    };
    document.body.replaceChildren(view);

    await vi.waitFor(() => expect(errorTitle(view)).toBe(copy.cameraErrors.denied.title));
    expect(view.querySelector('at-error-state')?.getAttribute('icon')).toBe('camera-off');
  });

  it('never blames the staff connection for a server failure', async () => {
    const { view, fakeQr } = mount({
      staffApi: new InMemoryStaffApi({ verifyFail: 'internal-error' }),
    });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(errorTitle(view)).toBe(copy.errors.unavailable.title));
    // The old failure copy said "revisa tu conexión" for every refusal.
    expect(view.textContent).not.toContain(copy.errors.offline.body);
    expect(view.textContent).toContain('avisa a tu encargado');
    // The staff member can hand the reference to their encargado.
    expect(view.textContent).toContain('Código de referencia: ALT-');
    expect(
      [...view.querySelectorAll('at-error-state button')].some(
        (button) => button.textContent === copy.errors.unavailable.action,
      ),
    ).toBe(true);

    // Retrying restarts the scanner (the scanned code is gone).
    [...view.querySelectorAll<HTMLButtonElement>('at-error-state button')]
      .find((button) => button.textContent === copy.errors.unavailable.action)
      ?.click();
    await vi.waitFor(() => expect(qr.running).toBe(true));
  });

  it('offers an offline verification that retries when the connection returns', async () => {
    const { view, fakeQr } = mount({
      staffApi: new InMemoryStaffApi({ verifyFail: 'network-unavailable' }),
    });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(errorTitle(view)).toBe(copy.errors.offline.title));
    const state = view.querySelector('at-error-state');
    expect(state?.getAttribute('retry-on-online')).not.toBeNull();
  });

  it('asks to scan again when the code cannot be read', async () => {
    const { view, fakeQr } = mount({
      staffApi: new InMemoryStaffApi({ verifyFail: 'validation-failed' }),
    });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('not-a-token');

    await vi.waitFor(() => expect(errorTitle(view)).toBe(copy.errors.invalidCode.title));
  });
});
