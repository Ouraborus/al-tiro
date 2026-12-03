import type { VerificationDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../../app/feature';
import { testServices } from '../../../app/test-support';
import { esMX } from '../../../i18n/es-MX';
import { InMemoryStaffApi } from '../../../services/api/in-memory-staff-api';
import { defineElements } from '../../../ui';
import { StaffShellView } from './staff-shell-view';
import { fieldProblem, signInFailure, SIGNED_OUT } from './staff-shell-state';
import { StaffShellService } from './staff-shell.service';

defineElements();
if (!customElements.get('at-staff-shell')) customElements.define('at-staff-shell', StaffShellView);

const copy = esMX.staff;
const shell = (setup = testServices(true, 'granted')) => {
  const navigate = vi.fn(() => Promise.resolve());
  const view = document.createElement('at-staff-shell') as StaffShellView;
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

const submit = (view: HTMLElement, storeCode: string, pin: string): void => {
  (view.querySelector('#staff-storeCode') as HTMLInputElement).value = storeCode;
  (view.querySelector('#staff-pin') as HTMLInputElement).value = pin;
  view.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
};

describe('staff shell service', () => {
  it('maps failures to what the counter needs to know', () => {
    expect(signInFailure('invalid-credentials')).toBe('invalid');
    expect(signInFailure('rate-limited')).toBe('rateLimited');
    expect(signInFailure('network-unavailable')).toBe('offline');
    expect(signInFailure('internal-error')).toBe('unavailable');
    // Only a rejected credential points at the PIN; a rate limit does not.
    expect(fieldProblem('invalid')).toBe(true);
    expect(fieldProblem('rateLimited')).toBe(false);
  });

  it('keeps the session while the tab lives and drops it on sign out', async () => {
    const { services, staffRecorder } = testServices();
    const service = new StaffShellService(services);

    expect(await service.signIn('demo', '0000')).toEqual({ ok: false, error: 'invalid' });
    expect(service.session()).toBeNull();

    const signedIn = await service.signIn(' demo ', '4821');
    expect(signedIn.ok).toBe(true);
    expect(staffRecorder?.signInRequests).toEqual(['demo:0000', 'demo:4821']);
    expect(service.session()?.store.name).toBe('Súper Al Tiro Demo');

    service.signOut();
    expect(service.session()).toBeNull();
  });
});

describe('staff shell screen', () => {
  it('asks for the store code and the PIN', () => {
    const { view } = shell();

    expect(view.querySelector('h1')?.textContent).toBe(copy.signIn.heading);
    expect(view.querySelector('label[for="staff-storeCode"]')?.textContent).toBe(copy.signIn.storeCode);
    const pin = view.querySelector<HTMLInputElement>('#staff-pin');
    expect(pin?.getAttribute('inputmode')).toBe('numeric');
    expect(pin?.type).toBe('password');
    expect(view.querySelector('[aria-live], [role="status"]')).not.toBeNull();
  });

  it('shows what to fix and keeps the form when the PIN is wrong', async () => {
    const { view } = shell();
    submit(view, 'demo', '0000');

    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__error')?.textContent).toBe(copy.signIn.errors.invalid),
    );
    expect(view.querySelector('form')).not.toBeNull();
    expect(view.querySelector('#staff-pin')?.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(view.querySelector('.staff-shell__error'));
  });

  it('explains a rate limit, keeps the typed PIN and leaves the form usable', async () => {
    const staffApi = new InMemoryStaffApi({ fail: 'rate-limited' });
    const { view } = shell(testServices(true, 'granted', null, { staffApi }));
    submit(view, 'demo', '4821');

    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__error')?.textContent).toBe(copy.signIn.errors.rateLimited),
    );
    expect(view.querySelector('form')).not.toBeNull();
    // What they typed survives, so the next attempt after the wait is one tap away.
    expect(view.querySelector<HTMLInputElement>('#staff-storeCode')?.value).toBe('demo');
    expect(view.querySelector<HTMLInputElement>('#staff-pin')?.value).toBe('4821');
    // The PIN is not the problem: no field is marked invalid.
    expect(view.querySelector('#staff-pin')?.getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(view.querySelector('.staff-shell__error'));
    expect(view.querySelector<HTMLButtonElement>('.at-button--primary')?.disabled).toBe(false);
  });

  it('shows the checks the store has performed', async () => {
    const setup = testServices();
    if (!setup.staffRecorder) throw new Error('the test needs the in-memory staff api');
    setup.staffRecorder.checks = 3;
    setup.staffRecorder.mismatches = 1;
    const { view } = shell(setup);
    submit(view, 'demo', '4821');

    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__checks-line')?.textContent).toBe(copy.home.checks.line(3, 1)),
    );
  });

  it('opens the staff home after a correct PIN', async () => {
    const { view } = shell();
    submit(view, 'demo', '4821');

    await vi.waitFor(() =>
      expect(view.querySelector('h1')?.textContent).toBe(copy.home.heading('Súper Al Tiro Demo')),
    );
    expect(document.activeElement).toBe(view.querySelector('h1'));
    const action = view.querySelector<HTMLAnchorElement>('.staff-shell__action');
    expect(action?.textContent).toContain(copy.home.verify);
    expect(action?.getAttribute('href')).toBe('/staff/verificar');
  });
});

describe('verify pass decision', () => {
  const valid: VerificationDto = {
    verdict: 'valid',
    receipt: {
      receiptId: 'r-1',
      lines: [],
      totalCentavos: 6_850,
      paidAt: '2026-12-01T12:01:00.000Z',
      paymentReference: null,
      verificationCount: 0,
      firstVerifiedAt: null,
    },
    check: { required: true, reason: 'high-risk-item' },
  } as VerificationDto;

  it('shows the decision the server took, and none for a pass that is not valid', async () => {
    const { resultState } = await import('../verify-pass/verify-pass-state');

    expect(resultState(valid)).toMatchObject({
      verdict: 'valid',
      decision: { required: true, reason: 'high-risk-item' },
    });
    for (const verdict of ['forged', 'already-verified', 'not-paid', 'expired'] as const) {
      const state = resultState({ verdict, receipt: null, check: null });
      expect(state).toMatchObject({ verdict, decision: null });
    }
  });

  it('never leaves a signed-out visitor on the verify screen without a session', () => {
    expect(SIGNED_OUT).toEqual({ kind: 'signed-out', submitting: false, error: null });
  });
});
