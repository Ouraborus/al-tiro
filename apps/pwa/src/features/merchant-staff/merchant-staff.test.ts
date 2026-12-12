import type {
  AccountRoleDto,
  CreateReviewerRequest,
  MerchantStaffReviewerDto,
  StoreProfileDto,
} from '@al-tiro/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppServices } from '../../app/composition-root';
import type { ViewContext } from '../../app/feature';
import { Router } from '../../app/router';
import { probeFeature, signInTestMerchant, testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { InMemoryMerchantApi } from '../../services/api/in-memory-merchant-api';
import { defineElements } from '../../ui';
import { merchantStaffFeature } from './index';
import { MerchantStaffView } from './merchant-staff-view';

defineElements();
if (!customElements.get('at-merchant-staff')) {
  customElements.define('at-merchant-staff', MerchantStaffView);
}

const copy = esMX.merchantStaff;

interface ReviewerSetup {
  readonly name: string;
  readonly email: string;
  readonly password?: string;
  /** Indexes into the stores the seller owns, oldest first. */
  readonly stores?: readonly number[];
}

const createStore = async (merchantApi: InMemoryMerchantApi, name: string) => {
  const result = await merchantApi.createStore({ name });
  if (!result.ok) throw new Error(`Could not create the test store: ${result.error}`);
  return result.value;
};

const createReviewer = async (
  merchantApi: InMemoryMerchantApi,
  input: CreateReviewerRequest,
): Promise<MerchantStaffReviewerDto> => {
  const result = await merchantApi.createStaff(input);
  if (!result.ok) throw new Error(`Could not create the test reviewer: ${result.error}`);
  return result.value;
};

const mount = async (
  options: {
    readonly storeNames?: readonly string[];
    readonly reviewers?: readonly ReviewerSetup[];
    readonly checks?: number;
    readonly services?: AppServices;
    readonly merchantApi?: InMemoryMerchantApi;
    /** Collects the shell signals the screen reports, for the demo-mode notice. */
    readonly signals?: unknown[];
  } = {},
) => {
  const merchantApi =
    options.merchantApi ?? new InMemoryMerchantApi({ staffChecksInWindow: options.checks ?? 0 });
  const services = options.services ?? testServices(true, 'granted', null, { merchantApi }).services;
  if (options.signals !== undefined) {
    services.bus.on('demo-mode', (signal) => options.signals?.push(signal));
  }
  await signInTestMerchant(merchantApi, services);
  const stores: StoreProfileDto[] = [];
  for (const name of options.storeNames ?? ['Súper Al Tiro Demo']) {
    stores.push(await createStore(merchantApi, name));
  }
  const reviewers: MerchantStaffReviewerDto[] = [];
  for (const reviewer of options.reviewers ?? []) {
    const storeIds = (reviewer.stores ?? []).map((index) => {
      const store = stores[index];
      if (!store) throw new Error(`Store index ${index} was not created`);
      return store.id;
    });
    reviewers.push(
      await createReviewer(merchantApi, {
        name: reviewer.name,
        email: reviewer.email,
        temporaryPassword: reviewer.password ?? 'clave temporal 1',
        storeIds,
      }),
    );
  }

  const view = document.createElement('at-merchant-staff') as MerchantStaffView;
  const navigate = vi.fn(() => Promise.resolve());
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services,
    navigate,
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, merchantApi, services, stores, reviewers, navigate };
};

/** Waits for the list load to leave the loading state. */
const settle = async (view: HTMLElement) => {
  await vi.waitFor(() => {
    expect(
      view.querySelector(
        '.merchant-staff__empty, .merchant-staff__reviewer, .merchant-staff__error, .merchant-staff__notice',
      ),
    ).not.toBeNull();
  });
};

const rows = (view: HTMLElement): readonly HTMLElement[] => [
  ...view.querySelectorAll<HTMLElement>('.merchant-staff__reviewer'),
];

const rowOf = (view: HTMLElement, name: string): HTMLElement =>
  rows(view).find((row) => row.querySelector('.merchant-staff__name')?.textContent === name) as HTMLElement;

const sheet = (view: HTMLElement, kind: 'add' | 'edit' | 'remove'): HTMLDialogElement =>
  view.querySelector<HTMLDialogElement>(`dialog[data-sheet="${kind}"]`) as HTMLDialogElement;

const button = (root: ParentNode, text: string): HTMLButtonElement =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent === text,
  ) as HTMLButtonElement;

const openAdd = (view: HTMLElement): HTMLDialogElement => {
  button(view, copy.add).click();
  return sheet(view, 'add');
};

const fill = (input: HTMLInputElement, value: string): void => {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

const check = (box: HTMLInputElement, checked: boolean): void => {
  box.checked = checked;
  box.dispatchEvent(new Event('change', { bubbles: true }));
};

const field = (dialog: HTMLDialogElement, name: string): HTMLInputElement =>
  dialog.querySelector<HTMLInputElement>(`input[name="${name}"]`) as HTMLInputElement;

const submit = (dialog: HTMLDialogElement): void => {
  dialog.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
};

describe('merchant staff screen', () => {
  // HACKATHON(#31): remove after Hackatón México 2026
  it('tells the shell the store is a hackathon demo so its notice can follow', async () => {
    const signals: unknown[] = [];
    const merchantApi = new InMemoryMerchantApi({ livePaymentsAllowed: false });
    const { view } = await mount({ merchantApi, storeNames: ['Abarrotes Demo'], signals });
    await settle(view);
    expect(signals).toContainEqual({ audience: 'merchant', simulated: true });
  });

  // HACKATHON(#31): remove after Hackatón México 2026
  it('reports a live store without the demo signal', async () => {
    const signals: unknown[] = [];
    const merchantApi = new InMemoryMerchantApi({ livePaymentsAllowed: true });
    const { view } = await mount({ merchantApi, storeNames: ['Abarrotes Real'], signals });
    await settle(view);
    expect(signals).toContainEqual({ audience: 'merchant', simulated: false });
  });

  it('shows the empty state and its way to add the first reviewer', async () => {
    const { view } = await mount();
    await settle(view);

    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
    expect(view.querySelector('.merchant-staff__empty h2')?.textContent).toBe(copy.empty.heading);
    expect(button(view, copy.add)).toBeTruthy();
    expect(rows(view)).toHaveLength(0);
  });

  it('lists every reviewer with their stores and their checks in the window', async () => {
    const { view } = await mount({
      storeNames: ['Tienda Uno', 'Tienda Dos'],
      checks: 3,
      reviewers: [{ name: 'Revisor Uno', email: 'revisor1@ejemplo.mx', stores: [0, 1] }],
    });
    await settle(view);

    expect(rows(view)).toHaveLength(1);
    const row = rowOf(view, 'Revisor Uno');
    expect(row.textContent).toContain('revisor1@ejemplo.mx');
    const chips = [...row.querySelectorAll<HTMLElement>('.merchant-staff__store')].map(
      (chip) => chip.textContent,
    );
    expect(chips).toEqual(['Tienda Uno', 'Tienda Dos']);
    expect(row.querySelector('.merchant-staff__checks')?.textContent).toBe(copy.checks(3));
  });

  it('creates a reviewer with the stores checked in the sheet and shows the one-time notice', async () => {
    const { view, merchantApi, stores } = await mount();
    await settle(view);

    const dialog = openAdd(view);
    expect(dialog).not.toBeNull();
    fill(field(dialog, 'name'), 'Revisor Nuevo');
    fill(field(dialog, 'email'), 'nuevo@ejemplo.mx');
    fill(field(dialog, 'password'), 'clave temporal nueva');
    // One store: it is preselected so adding a reviewer to it is one step.
    const storeBox = dialog.querySelector<HTMLInputElement>(
      `input[name="storeIds"][value="${stores[0]?.id}"]`,
    ) as HTMLInputElement;
    expect(storeBox.checked).toBe(true);

    submit(dialog);

    await vi.waitFor(() => expect(merchantApi.createStaffRequests).toHaveLength(1));
    expect(merchantApi.createStaffRequests[0]).toEqual({
      name: 'Revisor Nuevo',
      email: 'nuevo@ejemplo.mx',
      temporaryPassword: 'clave temporal nueva',
      storeIds: [stores[0]?.id],
    });

    await vi.waitFor(() => expect(view.querySelector('.merchant-staff__notice')).not.toBeNull());
    const notice = view.querySelector('.merchant-staff__notice') as HTMLElement;
    expect(notice.textContent).toContain(copy.notice.body);
    expect(notice.textContent).toContain('nuevo@ejemplo.mx');
    expect(notice.textContent).toContain(copy.notice.copyEmail);
    // The temporary password was shown once, in the form: it never reaches the page again.
    expect(view.textContent).not.toContain('clave temporal nueva');
    await vi.waitFor(() => expect(rowOf(view, 'Revisor Nuevo')).toBeTruthy());
  });

  it('keeps a taken email in the field and explains what to do', async () => {
    const { view } = await mount({
      reviewers: [{ name: 'Revisor Uno', email: 'ocupado@ejemplo.mx' }],
    });
    await settle(view);

    const dialog = openAdd(view);
    fill(field(dialog, 'name'), 'Revisor Dos');
    fill(field(dialog, 'email'), 'ocupado@ejemplo.mx');
    fill(field(dialog, 'password'), 'clave temporal dos');
    submit(dialog);

    await vi.waitFor(() => {
      expect(dialog.querySelector('#merchant-staff-email-error')?.textContent).toBe(copy.errors.emailInUse);
    });
    expect(field(dialog, 'email').getAttribute('aria-invalid')).toBe('true');
    // The sheet stays open so the seller can fix the address without retyping the rest.
    expect(sheet(view, 'add')).not.toBeNull();
  });

  it('saves only the stores that are still checked when editing', async () => {
    const { view, merchantApi, stores, reviewers } = await mount({
      storeNames: ['Tienda Uno', 'Tienda Dos'],
      reviewers: [{ name: 'Revisor Uno', email: 'revisor1@ejemplo.mx', stores: [0, 1] }],
    });
    await settle(view);

    rowOf(view, 'Revisor Uno').querySelector<HTMLButtonElement>('.merchant-staff__edit')?.click();
    const dialog = sheet(view, 'edit');
    expect(dialog).not.toBeNull();

    const first = dialog.querySelector<HTMLInputElement>(
      `input[name="storeIds"][value="${stores[0]?.id}"]`,
    ) as HTMLInputElement;
    expect(first.checked).toBe(true);
    check(first, false);
    submit(dialog);

    await vi.waitFor(() => expect(merchantApi.assignStaffRequests).toHaveLength(1));
    expect(merchantApi.assignStaffRequests[0]).toEqual({
      reviewerId: reviewers[0]?.id,
      storeIds: [stores[1]?.id],
    });
  });

  it('removes a reviewer only after the confirmation dialog', async () => {
    const { view, merchantApi, reviewers } = await mount({
      reviewers: [{ name: 'Revisor Uno', email: 'revisor1@ejemplo.mx' }],
    });
    await settle(view);

    rowOf(view, 'Revisor Uno').querySelector<HTMLButtonElement>('.merchant-staff__remove')?.click();
    const dialog = sheet(view, 'remove');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain(copy.remove.title('Revisor Uno'));
    expect(dialog.textContent).toContain(copy.remove.body);
    // Nothing was deleted just by opening the confirmation.
    expect(merchantApi.removeStaffRequests).toHaveLength(0);

    dialog.querySelector<HTMLButtonElement>('[data-action="confirm-remove"]')?.click();

    await vi.waitFor(() => expect(merchantApi.removeStaffRequests).toHaveLength(1));
    expect(merchantApi.removeStaffRequests[0]).toBe(reviewers[0]?.id);
    await vi.waitFor(() => expect(rows(view)).toHaveLength(0));
    await vi.waitFor(() => expect(view.querySelector('.merchant-staff__empty')).not.toBeNull());
  });

  it('announces the change in the polite live region', async () => {
    const { view } = await mount();
    await settle(view);

    const dialog = openAdd(view);
    fill(field(dialog, 'name'), 'Revisor Nuevo');
    fill(field(dialog, 'email'), 'nuevo@ejemplo.mx');
    fill(field(dialog, 'password'), 'clave temporal nueva');
    submit(dialog);

    await vi.waitFor(() => {
      expect(view.querySelector('.merchant-staff__announcer')?.textContent).toBe(
        copy.announce.created('Revisor Nuevo'),
      );
    });
  });
});

/** Stores the display hint, exactly as a successful sign-in would. */
const signInHint = (services: AppServices, role: AccountRoleDto): void => {
  services.merchantSession.save({
    token: 'session-token',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    merchant: { id: 'account-1', name: 'Cuenta', email: 'cuenta@ejemplo.mx', role, storeId: null },
  });
};

describe('the /alta/equipo route', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/');
  });

  const setup = (services: AppServices) => {
    const outlet = document.createElement('div');
    document.body.replaceChildren(outlet);
    const router = new Router({
      features: [
        probeFeature('home', '/', 1, 'probe-home', 'buyer'),
        probeFeature('staff', '/staff', 2, 'probe-staff', 'reviewer'),
        merchantStaffFeature,
      ],
      outlet,
      strings: esMX,
      services,
      win: window,
    });
    return { router, outlet };
  };

  it('is a seller screen', () => {
    expect(merchantStaffFeature.access).toBe('seller');
    expect(merchantStaffFeature.path).toBe('/alta/equipo');
    expect(merchantStaffFeature.title(esMX)).toBe(copy.title);
  });

  it.each([
    ['buyer', '/tiendas'],
    ['reviewer', '/staff'],
  ] as const)('sends a %s opening it to their own home', async (role, home) => {
    const services = testServices().services;
    signInHint(services, role);
    const { router } = setup(services);
    history.replaceState(null, '', '/alta/equipo');

    await router.start();

    expect(location.pathname).toBe(home);
    router.stop();
  });
});
