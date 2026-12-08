import type { VerificationDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../../app/feature';
import { PATHS } from '../../../app/paths';
import { testServices } from '../../../app/test-support';
import { esMX } from '../../../i18n/es-MX';
import { InMemoryStaffApi } from '../../../services/api/in-memory-staff-api';
import { defineElements, formatMoney } from '../../../ui';
import { StaffShellView } from './staff-shell-view';
import { fieldProblem, formatCheckedAt, signInFailure, SIGNED_OUT } from './staff-shell-state';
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

/** Stores the reviewer account hint the one login would have written. */
const saveReviewerSession = (
  services: ReturnType<typeof testServices>['services'],
  role: 'reviewer' | 'seller' = 'reviewer',
): void => {
  services.merchantSession.save({
    token: 'opaque',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    merchant: {
      id: 'merchant-reviewer',
      name: 'Revisor',
      email: 'revisor@ejemplo.mx',
      role,
      storeId: role === 'reviewer' ? 'store-demo' : null,
    },
  });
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

  it('turns the reviewer account session into the store, with no PIN', async () => {
    const staffApi = new InMemoryStaffApi();
    const setup = testServices(true, 'granted', null, { staffApi });
    saveReviewerSession(setup.services);
    const { view } = shell(setup);

    await vi.waitFor(() =>
      expect(view.querySelector('h1')?.textContent).toBe(copy.home.heading('Súper Al Tiro Demo')),
    );
    // No second credential: the account session names the store and the token stays null.
    expect(view.querySelector('#staff-pin')).toBeNull();
    expect(view.querySelector('form')).toBeNull();
    expect(setup.services.staffSession.load()?.token).toBeNull();
  });

  it('sends a reviewer whose cookie is gone to the login and clears the stale hint', async () => {
    const staffApi = new InMemoryStaffApi({ meFail: 'unauthorized' });
    const setup = testServices(true, 'granted', null, { staffApi });
    saveReviewerSession(setup.services);
    const { view, navigate } = shell(setup);

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        `${PATHS.access}?motivo=sesion&volver=${encodeURIComponent(PATHS.staff)}`,
        { replace: true },
      ),
    );
    expect(setup.services.merchantSession.load()).toBeNull();
    expect(view.querySelector('h1')).not.toBeNull();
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

  it('keeps the document title on the visible screen across sign-in and sign-out (#255)', async () => {
    const { view } = shell();
    expect(document.title).toBe(`${copy.signIn.title} · ${esMX.app.name}`);

    submit(view, 'demo', '4821');
    await vi.waitFor(() =>
      expect(view.querySelector('h1')?.textContent).toBe(copy.home.heading('Súper Al Tiro Demo')),
    );
    expect(document.title).toBe(`${copy.home.title} · ${esMX.app.name}`);

    [...view.querySelectorAll<HTMLButtonElement>('.staff-shell__band button')]
      .find((button) => button.textContent === copy.home.signOut)
      ?.click();
    await vi.waitFor(() => expect(view.querySelector('form')).not.toBeNull());
    expect(document.title).toBe(`${copy.signIn.title} · ${esMX.app.name}`);
  });

  it('titles a fresh mount by the session it restores (#255)', async () => {
    const setup = testServices();
    const first = shell(setup);
    submit(first.view, 'demo', '4821');
    await vi.waitFor(() =>
      expect(first.view.querySelector('h1')?.textContent).toBe(copy.home.heading('Súper Al Tiro Demo')),
    );

    const second = shell(setup);
    await vi.waitFor(() =>
      expect(second.view.querySelector('h1')?.textContent).toBe(copy.home.heading('Súper Al Tiro Demo')),
    );
    expect(document.title).toBe(`${copy.home.title} · ${esMX.app.name}`);
  });
});

describe('recent differences panel (#85)', () => {
  const differences = [
    {
      receiptId: 'r-2',
      totalCentavos: 4_200,
      checkedAt: '2026-12-01T12:03:00.000Z',
      outcome: 'mismatch' as const,
    },
    {
      receiptId: 'r-1',
      totalCentavos: 2_650,
      checkedAt: '2026-12-01T11:59:00.000Z',
      outcome: 'mismatch' as const,
    },
  ];
  const receipts = {
    'r-2': {
      receiptId: 'r-2',
      totalCentavos: 4_200,
      lines: [
        {
          kind: 'unit' as const,
          key: 'p-pan',
          productId: 'p-pan',
          name: 'Pan de caja',
          unitPriceCentavos: 4_200,
          quantity: 1,
          totalCentavos: 4_200,
        },
      ],
    },
  };
  const staffApi = () => new InMemoryStaffApi({ differences, receipts });

  it('lists amount and time, newest first, and announces the count', async () => {
    const { view } = shell(testServices(true, 'granted', null, { staffApi: staffApi() }));
    submit(view, 'demo', '4821');

    await vi.waitFor(() => expect(view.querySelectorAll('.staff-shell__difference')).toHaveLength(2));
    const rows = [...view.querySelectorAll<HTMLElement>('.staff-shell__difference')];
    expect(rows[0]?.querySelector('.at-row__title')?.textContent).toBe(formatMoney(4_200));
    expect(rows[0]?.querySelector('.at-row__meta')?.textContent).toBe(
      formatCheckedAt(differences[0]?.checkedAt ?? ''),
    );
    expect(rows[1]?.querySelector('.at-row__title')?.textContent).toBe(formatMoney(2_650));
    // The section heading is what the issue asks for.
    expect(view.querySelector('.staff-shell__differences-title')?.textContent).toBe(
      copy.home.differences.title,
    );
    // The read is announced politely, so a screen reader hears the list arrive.
    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__differences-status')?.textContent).toBe(
        copy.home.differences.announce(2),
      ),
    );
  });

  it('opens the receipt behind a row with the same lines the verify screen shows', async () => {
    const { view } = shell(testServices(true, 'granted', null, { staffApi: staffApi() }));
    submit(view, 'demo', '4821');
    await vi.waitFor(() => expect(view.querySelectorAll('.staff-shell__difference')).toHaveLength(2));

    view.querySelector<HTMLButtonElement>('.staff-shell__difference')?.click();

    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__receipt-title')?.textContent).toBe(
        copy.home.differences.receipt.title,
      ),
    );
    expect(view.querySelector('at-bottom-sheet dialog')?.hasAttribute('open')).toBe(true);
    await vi.waitFor(() => expect(view.querySelectorAll('.at-receipt-lines__item')).toHaveLength(1));
    expect(view.querySelector('.at-receipt-lines__name')?.textContent).toBe('Pan de caja');
    expect(view.querySelector('.at-receipt-lines__detail')?.textContent).toBe(
      copy.receiptLines.unitLine(1, formatMoney(4_200)),
    );
    expect(view.querySelector('.staff-shell__receipt-total-value')?.textContent).toBe('$42.00');

    view.querySelector<HTMLButtonElement>('.staff-shell__receipt-head .at-button')?.click();
    expect(view.querySelector('at-bottom-sheet dialog')?.hasAttribute('open')).toBe(false);
  });

  it('shows a neutral empty state when the store has no differences', async () => {
    const { view } = shell();
    submit(view, 'demo', '4821');

    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__differences-empty h3')?.textContent).toBe(
        copy.home.differences.emptyTitle,
      ),
    );
    expect(view.querySelector('.staff-shell__differences-empty')?.textContent).toContain(
      copy.home.differences.emptyBody,
    );
    // Nobody is blamed and no row pretends to exist.
    expect(view.querySelectorAll('.staff-shell__difference')).toHaveLength(0);
    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__differences-status')?.textContent).toBe(
        copy.home.differences.announce(0),
      ),
    );
  });

  it('says the list could not load and offers a retry, instead of pretending it is empty', async () => {
    const { view } = shell(
      testServices(true, 'granted', null, {
        staffApi: new InMemoryStaffApi({ differencesFail: 'internal-error' }),
      }),
    );
    submit(view, 'demo', '4821');

    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__differences-note')?.textContent).toBe(
        copy.home.differences.unavailable,
      ),
    );
    expect(view.querySelector('.staff-shell__differences-empty')).toBeNull();
    expect(view.querySelector('.staff-shell__differences-content .at-button')?.textContent).toBe(
      copy.home.differences.retry,
    );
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
