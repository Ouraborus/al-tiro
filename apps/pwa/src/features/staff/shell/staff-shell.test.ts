import type { VerificationDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../../app/feature';
import { PATHS } from '../../../app/paths';
import { testServices } from '../../../app/test-support';
import { esMX } from '../../../i18n/es-MX';
import { InMemoryStaffApi } from '../../../services/api/in-memory-staff-api';
import { defineElements, formatMoney } from '../../../ui';
import { StaffShellView } from './staff-shell-view';
import { formatCheckedAt, LOADING } from './staff-shell-state';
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

/**
 * Mounts `/staff` the way a reviewer arrives from the one login: the account hint is saved and
 * the screen resolves its store from the account session. Waits for the staff home to render.
 */
const openAsReviewer = async (
  options: Parameters<typeof testServices>[3] = {},
): Promise<ReturnType<typeof shell>> => {
  const setup = testServices(true, 'granted', null, options);
  saveReviewerSession(setup.services);
  const mounted = shell(setup);
  await vi.waitFor(() =>
    expect(mounted.view.querySelector('h1')?.textContent).toBe(copy.home.oneStore('Súper Al Tiro Demo')),
  );
  return mounted;
};

describe('staff shell service', () => {
  it('turns the reviewer account session into the stored store, with no credential', async () => {
    const { services } = testServices();
    const service = new StaffShellService(services);

    expect(service.session()).toBeNull();
    expect(await service.provisionFromAccount()).toBe('ok');
    // No second credential: only the stores the staff home may show (#336).
    expect(service.session()).toEqual({
      stores: [{ id: 'store-demo', name: 'Súper Al Tiro Demo' }],
    });
    expect(service.store()).toEqual({ id: 'store-demo', name: 'Súper Al Tiro Demo' });

    service.signOut();
    expect(service.session()).toBeNull();
  });

  it('stores nothing when the account session is rejected', async () => {
    const staffApi = new InMemoryStaffApi({ meFail: 'unauthorized' });
    const { services } = testServices(true, 'granted', null, { staffApi });
    const service = new StaffShellService(services);

    expect(await service.provisionFromAccount()).toBe('session');
    expect(service.session()).toBeNull();
  });

  it('keeps the session and returns the reason when the account read fails transiently', async () => {
    const staffApi = new InMemoryStaffApi({ meFail: 'network-unavailable' });
    const { services } = testServices(true, 'granted', null, { staffApi });
    const service = new StaffShellService(services);

    // A network failure is not a rejected credential: the reviewer keeps their session and the
    // screen must offer a retry instead of signing the device out (#304).
    expect(await service.provisionFromAccount()).toEqual(
      expect.objectContaining({ kind: 'offline', code: 'network-unavailable' }),
    );
    expect(service.session()).toBeNull();
    expect(await service.provisionFromAccount()).toEqual(expect.objectContaining({ kind: 'offline' }));
  });
});

describe('staff shell zero-store reviewer (#339)', () => {
  it('stores the empty assignment so the screen can say there is nothing to verify', async () => {
    const staffApi = new InMemoryStaffApi({ stores: [] });
    const { services } = testServices(true, 'granted', null, { staffApi });
    const service = new StaffShellService(services);

    expect(await service.provisionFromAccount()).toBe('ok');
    expect(service.session()).toEqual({ stores: [] });
    expect(service.store()).toBeNull();
  });

  it('shows the empty state and hides the scanner, never a retryable failure', async () => {
    const staffApi = new InMemoryStaffApi({ stores: [] });
    const setup = testServices(true, 'granted', null, { staffApi });
    saveReviewerSession(setup.services);
    const { view, navigate } = shell(setup);

    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__no-stores')?.textContent).toContain(copy.home.noStores.title),
    );
    expect(view.textContent).toContain(copy.home.noStores.body);
    // Nothing to scan for and no store to scope the lists to: none of it renders.
    expect(view.querySelector('.staff-shell__action')).toBeNull();
    expect(view.querySelector('.staff-shell__store-select')).toBeNull();
    expect(view.querySelector('.staff-shell__differences')).toBeNull();
    expect(view.querySelector('at-error-state')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    // The empty assignment is real state, not a transient failure: a reload keeps it.
    expect(setup.services.staffSession.load()).toEqual({ stores: [] });
  });
});

describe('staff shell store list (#339)', () => {
  const TWO_STORES = [
    { id: 'store-demo', name: 'Súper Al Tiro Demo' },
    { id: 'store-norte', name: 'Sucursal Norte' },
  ] as const;

  /** Mounts `/staff` for a reviewer whose account resolves the given stores. */
  const openWithStores = async (stores = TWO_STORES) => {
    const staffApi = new InMemoryStaffApi({ stores });
    const setup = testServices(true, 'granted', null, { staffApi });
    saveReviewerSession(setup.services);
    const mounted = shell(setup);
    await vi.waitFor(() => expect(mounted.view.querySelector('.staff-shell__store-select')).not.toBeNull());
    return { ...mounted, staffApi };
  };

  it('greets the one store it verifies at, with no selector', async () => {
    const { view } = await openAsReviewer();

    expect(view.querySelector('h1')?.textContent).toBe(copy.home.oneStore('Súper Al Tiro Demo'));
    expect(view.querySelector('.staff-shell__store-select')).toBeNull();
  });

  it('counts the stores it verifies at when there are several', async () => {
    const { view } = await openWithStores();

    expect(view.querySelector('h1')?.textContent).toBe(copy.home.severalStores(2));
  });

  it('offers a labelled native selector that scopes both lists to the chosen store', async () => {
    const { view, staffApi } = await openWithStores();

    const select = view.querySelector<HTMLSelectElement>('.staff-shell__store-select');
    const label = view.querySelector<HTMLLabelElement>('label[for="staff-store-select"]');
    if (!select) throw new Error('the several-store staff home needs the store selector');
    expect(select).not.toBeNull();
    expect(label?.textContent).toBe(copy.home.store.label);
    expect(select?.id).toBe('staff-store-select');
    expect([...(select?.options ?? [])].map((option) => option.value)).toEqual(['store-demo', 'store-norte']);

    await vi.waitFor(() => expect(staffApi.recentDifferencesStoreIds.at(-1)).toBe('store-demo'));
    await vi.waitFor(() => expect(staffApi.summaryStoreIds.at(-1)).toBe('store-demo'));

    select.value = 'store-norte';
    select.dispatchEvent(new Event('change', { bubbles: true }));

    await vi.waitFor(() => expect(staffApi.recentDifferencesStoreIds.at(-1)).toBe('store-norte'));
    await vi.waitFor(() => expect(staffApi.summaryStoreIds.at(-1)).toBe('store-norte'));
    // The change is announced, so a screen reader hears which store the lists now show.
    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__store-status')?.textContent).toBe(
        copy.home.store.changed('Sucursal Norte'),
      ),
    );
  });

  it('remembers the chosen store per account', async () => {
    const staffApi = new InMemoryStaffApi({ stores: TWO_STORES });
    const setup = testServices(true, 'granted', null, { staffApi });
    saveReviewerSession(setup.services);
    const first = shell(setup);
    await vi.waitFor(() => expect(first.view.querySelector('.staff-shell__store-select')).not.toBeNull());
    const select = first.view.querySelector<HTMLSelectElement>('.staff-shell__store-select');
    if (!select) throw new Error('the several-store staff home needs the store selector');
    select.value = 'store-norte';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(setup.services.staffSession.selectedStoreId('merchant-reviewer')).toBe('store-norte'),
    );

    // A reload keeps the session and the choice: the same account opens on its store.
    const second = shell(setup);
    await vi.waitFor(() =>
      expect(second.view.querySelector<HTMLSelectElement>('.staff-shell__store-select')?.value).toBe(
        'store-norte',
      ),
    );

    // Another account on the same phone never inherits it: the choice is per account.
    setup.services.merchantSession.save({
      token: 'opaque',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      merchant: {
        id: 'merchant-other',
        name: 'Otra persona',
        email: 'otra@ejemplo.mx',
        role: 'reviewer',
        storeId: null,
      },
    });
    const third = shell(setup);
    await vi.waitFor(() =>
      expect(third.view.querySelector<HTMLSelectElement>('.staff-shell__store-select')?.value).toBe(
        'store-demo',
      ),
    );
  });

  it('clears the remembered store on sign out (#195)', async () => {
    const { view, services } = await openWithStores();
    const select = view.querySelector<HTMLSelectElement>('.staff-shell__store-select');
    if (!select) throw new Error('the several-store staff home needs the store selector');
    select.value = 'store-norte';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(services.staffSession.selectedStoreId('merchant-reviewer')).toBe('store-norte'),
    );

    [...view.querySelectorAll<HTMLButtonElement>('.staff-shell__band button')]
      .find((button) => button.textContent === copy.home.signOut)
      ?.click();

    expect(services.staffSession.selectedStoreId('merchant-reviewer')).toBeNull();
    expect(services.staffSession.load()).toBeNull();
  });
});

describe('staff shell screen', () => {
  it('resolves the store from the reviewer account session, with no form at all', async () => {
    const { view, services } = await openAsReviewer();

    expect(view.querySelector('#staff-pin')).toBeNull();
    expect(view.querySelector('form')).toBeNull();
    expect(view.querySelector('input')).toBeNull();
    expect(services.staffSession.load()).toEqual({
      stores: [{ id: 'store-demo', name: 'Súper Al Tiro Demo' }],
    });
  });

  it('sends a reviewer whose account session is gone to the one login and clears the stale hint', async () => {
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
    expect(setup.services.staffSession.load()).toBeNull();
    expect(view.querySelector('h1')).not.toBeNull();
  });

  it('keeps the session and offers a retry when the account read has no network', async () => {
    const staffApi = new InMemoryStaffApi({ meFail: 'network-unavailable' });
    const setup = testServices(true, 'granted', null, { staffApi });
    saveReviewerSession(setup.services);
    const { view, navigate } = shell(setup);

    await vi.waitFor(() =>
      expect(view.querySelector('at-error-state .at-error__heading')?.textContent).toBe(
        copy.home.loadingError.title,
      ),
    );
    // A transient read failure never signs the device out (#304): no navigation, session kept.
    expect(navigate).not.toHaveBeenCalled();
    expect(setup.services.merchantSession.load()).not.toBeNull();
    expect(setup.services.staffSession.load()).toBeNull();

    // Retry asks again in place; once the API answers, the staff home opens without a reload.
    vi.spyOn(staffApi, 'me').mockResolvedValue({
      ok: true,
      status: 200,
      requestId: null,
      retryAfterSeconds: null,
      value: { stores: [{ id: 'store-demo', name: 'Súper Al Tiro Demo' }] },
    });
    view.querySelector<HTMLButtonElement>('at-error-state .at-error__actions button')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector('h1')?.textContent).toBe(copy.home.oneStore('Súper Al Tiro Demo')),
    );
  });

  it('shows the checks the store has performed', async () => {
    const setup = testServices();
    if (!setup.staffRecorder) throw new Error('the test needs the in-memory staff api');
    setup.staffRecorder.checks = 3;
    setup.staffRecorder.mismatches = 1;
    saveReviewerSession(setup.services);
    const { view } = shell(setup);

    await vi.waitFor(() =>
      expect(view.querySelector('.staff-shell__checks-line')?.textContent).toBe(copy.home.checks.line(3, 1)),
    );
  });

  it('opens the staff home after the account resolves the store', async () => {
    const { view } = await openAsReviewer();

    expect(document.activeElement).toBe(view.querySelector('h1'));
    const action = view.querySelector<HTMLAnchorElement>('.staff-shell__action');
    expect(action?.textContent).toContain(copy.home.verify);
    expect(action?.getAttribute('href')).toBe('/staff/verificar');
  });

  it('one sign out closes the account session and the staff hint together', async () => {
    const { view, services, navigate } = await openAsReviewer();

    [...view.querySelectorAll<HTMLButtonElement>('.staff-shell__band button')]
      .find((button) => button.textContent === copy.home.signOut)
      ?.click();

    expect(services.merchantSession.load()).toBeNull();
    expect(services.staffSession.load()).toBeNull();
    expect(navigate).toHaveBeenCalledWith(PATHS.access, { replace: true });
  });

  it('titles a fresh mount by the store it restores (#255)', async () => {
    const setup = testServices();
    saveReviewerSession(setup.services);
    const first = shell(setup);
    await vi.waitFor(() =>
      expect(first.view.querySelector('h1')?.textContent).toBe(copy.home.oneStore('Súper Al Tiro Demo')),
    );

    // A reload keeps `sessionStorage`: the home paints without waiting for another `me()` read.
    const second = shell(setup);
    await vi.waitFor(() =>
      expect(second.view.querySelector('h1')?.textContent).toBe(copy.home.oneStore('Súper Al Tiro Demo')),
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
      subtotalCentavos: 4_200,
      discounts: [],
      simulated: false,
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
    const { view } = await openAsReviewer({ staffApi: staffApi() });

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
    const { view } = await openAsReviewer({ staffApi: staffApi() });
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

  it('shows the demo discount in the receipt behind a difference (#330)', async () => {
    const discountedReceipts = {
      ...receipts,
      'r-2': {
        ...receipts['r-2'],
        totalCentavos: 1,
        subtotalCentavos: 4_200,
        discounts: [{ code: 'demo' as const, amountCentavos: 4_199 }],
      },
    };
    const { view } = await openAsReviewer({
      staffApi: new InMemoryStaffApi({ differences, receipts: discountedReceipts }),
    });
    await vi.waitFor(() => expect(view.querySelectorAll('.staff-shell__difference')).toHaveLength(2));
    view.querySelector<HTMLButtonElement>('.staff-shell__difference')?.click();

    await vi.waitFor(() => expect(view.querySelector('.at-price-summary')).not.toBeNull());
    const terms = [...view.querySelectorAll('.at-price-summary dt')].map((node) => node.textContent);
    expect(terms).toEqual(['Subtotal', 'Descuento de demostración', 'Pagado']);
    // The old single total row would contradict the receipt; the summary is the only total.
    expect(view.querySelector('.staff-shell__receipt-total')).toBeNull();
  });

  it('shows a neutral empty state when the store has no differences', async () => {
    const { view } = await openAsReviewer();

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
    const { view } = await openAsReviewer({
      staffApi: new InMemoryStaffApi({ differencesFail: 'internal-error' }),
    });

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
      storeName: 'Súper Al Tiro Demo',
      lines: [],
      totalCentavos: 6_850,
      subtotalCentavos: 6_850,
      discounts: [],
      paidAt: '2026-12-01T12:01:00.000Z',
      paymentReference: null,
      verificationCount: 0,
      firstVerifiedAt: null,
      simulated: false,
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

  it('starts the staff shell in the loading state, never in a form', () => {
    expect(LOADING).toEqual({ kind: 'loading' });
  });
});
