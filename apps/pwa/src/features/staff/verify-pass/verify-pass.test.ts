import type { VerificationDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../../app/feature';
import { testServices, type TestServicesOptions } from '../../../app/test-support';
import { esMX } from '../../../i18n/es-MX';
import { InMemoryStaffApi } from '../../../services/api/in-memory-staff-api';
import { FakeQrScanner } from '../../../services/scanner/fake-qr-scanner';
import { defineElements } from '../../../ui';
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
        totalCentavos: 6_850,
        paidAt: '2026-12-01T12:01:00.000Z',
        paymentReference: 'SPEI-DEMO-1',
        verificationCount: 1,
        firstVerifiedAt: '2026-12-01T12:01:00.000Z',
      },
      check: { required, reason: 'spot-check' },
    }),
  });

/** Signs staff in, then mounts the verify screen with the given scripts. */
const mount = (options: TestServicesOptions = {}, signedIn = true) => {
  const setup = testServices(true, 'granted', null, options);
  if (signedIn) {
    setup.services.staffSession.save({
      token: 'staff-token',
      store: { id: 'store-demo', name: 'Súper Al Tiro Demo' },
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

/** The scripted camera of the test services, which must be the default fake. */
const camera = (fakeQr: unknown) => {
  if (!fakeQr || typeof (fakeQr as { read?: unknown }).read !== 'function') {
    throw new Error('the test needs the fake QR scanner');
  }
  return fakeQr as FakeQrScanner;
};

describe('staff verify screen', () => {
  it('sends staff to sign in when there is no session', () => {
    const { view } = mount({}, false);

    expect(panelTitle(view)).toBe(copy.sessionLost.title);
    expect(view.querySelector('a')?.getAttribute('href')).toBe('/staff');
    expect(view.querySelector('video')).toBeNull();
  });

  it('scans a genuine pass and asks for the quick check the policy chose', async () => {
    const { view, fakeQr } = mount({ staffApi: withCheck(true) });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    expect(view.querySelector('.staff-verify__status')?.textContent).toBe(copy.scanning);

    qr.read('AT1.signed-token');

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.check.title));
    expect(view.querySelectorAll('.staff-verify__item')).toHaveLength(2);
    expect(view.querySelector('.staff-verify__paid')?.textContent).toBe(copy.check.paid('$68.50'));
    expect(qr.running).toBe(false);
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

  it('shows why a forged pass cannot be trusted, with no purchase details', async () => {
    const forged: VerificationDto = { verdict: 'forged', receipt: null, check: null } as VerificationDto;
    const { view, fakeQr } = mount({ staffApi: new InMemoryStaffApi({ verification: forged }) });
    const qr = camera(fakeQr);
    await vi.waitFor(() => expect(qr.running).toBe(true));
    qr.read('not-a-real-token');

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.verdicts.forged.title));
    expect(view.querySelector('.staff-verify__items')).toBeNull();
    expect(view.textContent).toContain(copy.verdicts.forged.body);
  });

  it('asks for the camera permission when it was denied', async () => {
    const setup = testServices(true, 'denied', null, { qr: new FakeQrScanner('denied') });
    setup.services.staffSession.save({
      token: 'staff-token',
      store: { id: 'store-demo', name: 'Súper Al Tiro Demo' },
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

    await vi.waitFor(() => expect(panelTitle(view)).toBe(copy.cameraErrors.denied.title));
  });
});
