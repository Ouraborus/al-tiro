import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { signInTestMerchant, testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { InMemoryMerchantApi } from '../../services/api/in-memory-merchant-api';
import { FakeGoogleSignIn } from '../../services/google-sign-in';
import type { GoogleSignIn } from '../../services/google-sign-in';
import { defineElements, type AtDemoAccounts } from '../../ui';
import {
  emailProblem,
  googleAuthError,
  googleEmailHint,
  nameProblem,
  passwordProblem,
} from './merchant-auth-state';
import { MerchantAuthService } from './merchant-auth.service';
import { MerchantAuthView } from './merchant-auth-view';

defineElements();
if (!customElements.get('at-merchant-auth')) {
  customElements.define('at-merchant-auth', MerchantAuthView);
}

const copy = esMX.access;

/** The text of the selection inside the mounted screen (the shared error heading, a field note). */
const text = (view: HTMLElement, selector: string): string | null | undefined =>
  view.querySelector(selector)?.textContent;

const mount = (
  options: {
    readonly merchantApi?: InMemoryMerchantApi;
    readonly query?: string;
    readonly googleSignIn?: GoogleSignIn;
  } = {},
) => {
  const merchantApi = options.merchantApi ?? new InMemoryMerchantApi();
  const setup = testServices(true, 'granted', null, {
    merchantApi,
    ...(options.googleSignIn ? { googleSignIn: options.googleSignIn } : {}),
  });
  const view = document.createElement('at-merchant-auth') as MerchantAuthView;
  const navigate = vi.fn(() => Promise.resolve());
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(options.query ?? ''),
    strings: esMX,
    services: setup.services,
    navigate,
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, merchantApi, navigate, ...setup };
};

/** Runs `run` with a matchMedia that matches only `(min-width: 48rem)` (or not). */
const withMatchMedia = <T>(matches: boolean, run: () => T): T => {
  const original = window.matchMedia;
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === '(min-width: 48rem)' ? matches : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => false),
  })) as unknown as typeof window.matchMedia;
  try {
    return run();
  } finally {
    window.matchMedia = original;
  }
};

const setValue = (view: HTMLElement, name: string, value: string): void => {
  const input = view.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (!input) throw new Error(`Missing field ${name}`);
  input.value = value;
  // What a merchant typing (or autofill) does: the view keeps the value for later re-renders.
  input.dispatchEvent(new Event('input'));
};

const submit = (view: HTMLElement): void => {
  view.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
};

/** Picks a role in the sign-up radios, as a person tapping the card would. */
const chooseRole = (view: HTMLElement, role: 'buyer' | 'seller'): void => {
  const input = view.querySelector<HTMLInputElement>(`input[name="account-role"][value="${role}"]`);
  if (!input) throw new Error(`Missing role ${role}`);
  input.checked = true;
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

const switchMode = (view: HTMLElement): void => {
  view.querySelector<HTMLButtonElement>('.merchant-auth__switch')?.click();
};

/** A JWT-shaped ID token: the payload is what Google asserted, the rest is opaque to the PWA. */
const googleJwt = (email: string): string => {
  const encode = (value: unknown): string =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'RS256' })}.${encode({ email })}.signature`;
};

describe('merchant auth state', () => {
  it('validates what the form can check before spending a request', () => {
    expect(nameProblem(' A ')).toBe(true);
    expect(nameProblem('Katia López')).toBe(false);
    expect(emailProblem('katia@ejemplo.mx')).toBe(false);
    expect(emailProblem('katia@ejemplo')).toBe(true);
    expect(passwordProblem('corta')).toBe(true);
    expect(passwordProblem('frijoles con pan')).toBe(false);
  });

  it('maps Google sign-in failures to specific messages', () => {
    // A rejected or malformed ID token is the same story for the merchant: Google was not believed.
    expect(googleAuthError('invalid-credentials')).toBe('invalidToken');
    expect(googleAuthError('validation-failed')).toBe('invalidToken');
    // An unreachable JWKS is the provider being down, not a bad credential.
    expect(googleAuthError('identity-provider-unavailable')).toBe('providerUnavailable');
    expect(googleAuthError('rate-limited')).toBe('rateLimited');
    expect(googleAuthError('network-unavailable')).toBe('offline');
    expect(googleAuthError('internal-error')).toBe('unavailable');
    // A password account owns the address: the merchant must sign in with that password (#173).
    expect(googleAuthError('account-requires-password')).toBe('accountRequiresPassword');
  });

  it('reads the Google email from the ID token as a form hint only', () => {
    // A malformed token is not a problem here: the API is the one that verifies credentials.
    expect(googleEmailHint('not-a-jwt')).toBeNull();
    expect(googleEmailHint('a.%%%.c')).toBeNull();
    expect(googleEmailHint(googleJwt('katia@ejemplo.mx'))).toBe('katia@ejemplo.mx');
  });
});

describe('merchant auth service', () => {
  it('keeps the session the API returns on sign up', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const service = new MerchantAuthService(testServices(true, 'granted', null, { merchantApi }).services);

    const result = await service.signUp('Katia López', 'katia@ejemplo.mx', 'frijoles con pan', 'seller');

    expect(result.ok).toBe(true);
    expect(service.session()?.merchant.email).toBe('katia@ejemplo.mx');
    expect(merchantApi.signUpRequests).toEqual([
      { name: 'Katia López', email: 'katia@ejemplo.mx', password: 'frijoles con pan', role: 'seller' },
    ]);
  });

  it('signs out on the server, then forgets the session on the device', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = testServices(true, 'granted', null, { merchantApi });
    const service = new MerchantAuthService(setup.services);
    expect(
      await service.signUp('Katia López', 'katia@ejemplo.mx', 'frijoles con pan', 'seller'),
    ).toMatchObject({
      ok: true,
    });
    const signOut = vi.spyOn(merchantApi, 'signOut');

    await service.signOut();

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(service.session()).toBeNull();
    // The fake's server session is revoked: a later merchant call has no credential.
    expect(await merchantApi.me()).toMatchObject({ ok: false, error: 'unauthorized' });
  });

  it('signing out clears the merchant device state so the next merchant starts clean', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = testServices(true, 'granted', null, { merchantApi });
    const service = new MerchantAuthService(setup.services);
    await service.signUp('Katia López', 'katia@ejemplo.mx', 'frijoles con pan', 'seller');
    setup.services.merchantStoreRecord.save({
      id: 'store-x',
      name: 'Abarrotes X',
      branch: null,
      entryCode: 'x',
      paymentMode: 'demo',
      entryPath: '/s/x',
      copiedProducts: 0,
      livePaymentsAllowed: true,
    });
    setup.services.merchantStoreRecord.saveSelectedId('store-x');

    await service.signOut();

    expect(setup.services.merchantStoreRecord.load()).toBeNull();
    expect(setup.services.merchantStoreRecord.loadSelectedId()).toBeNull();
    // A different merchant signs in on the same phone: no trace of the previous store (#195).
    expect(
      await service.signUp('Otra Persona', 'otra@ejemplo.mx', 'frijoles con pan', 'seller'),
    ).toMatchObject({
      ok: true,
    });
    expect(setup.services.merchantStoreRecord.load()).toBeNull();
  });

  it('does not call the API for a short password or bad email', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const service = new MerchantAuthService(testServices(true, 'granted', null, { merchantApi }).services);

    expect(await service.signUp('Katia', 'katia@ejemplo.mx', 'corta', 'seller')).toEqual({
      ok: false,
      failure: { kind: 'field', field: 'newPassword' },
    });
    expect(await service.signIn('katia@ejemplo', 'frijoles con pan')).toEqual({
      ok: false,
      failure: { kind: 'field', field: 'email' },
    });
    expect(merchantApi.signUpRequests).toEqual([]);
    expect(merchantApi.signInRequests).toEqual([]);
  });

  it('keeps the session a Google sign-in opens', async () => {
    const merchantApi = new InMemoryMerchantApi({
      googleAccounts: { 'google-token': { name: 'Katia López', email: 'katia@ejemplo.mx' } },
    });
    const service = new MerchantAuthService(testServices(true, 'granted', null, { merchantApi }).services);

    const result = await service.signInWithGoogle('google-token');

    expect(result.ok).toBe(true);
    expect(service.session()?.merchant.email).toBe('katia@ejemplo.mx');
    expect(merchantApi.googleSignInRequests).toEqual([{ idToken: 'google-token', role: 'seller' }]);
  });

  it('reports a forged Google token without opening a session', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const service = new MerchantAuthService(testServices(true, 'granted', null, { merchantApi }).services);

    expect(await service.signInWithGoogle('forged-token')).toEqual({
      ok: false,
      error: 'invalidToken',
    });
    expect(service.session()).toBeNull();
  });

  it('never calls the API with an empty Google token', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const service = new MerchantAuthService(testServices(true, 'granted', null, { merchantApi }).services);

    expect(await service.signInWithGoogle('   ')).toEqual({ ok: false, error: 'invalidToken' });
    expect(merchantApi.googleSignInRequests).toEqual([]);
  });
});

describe('merchant auth screen', () => {
  it('links to the privacy notice below the form', () => {
    const { view } = mount();
    const link = view.querySelector<HTMLAnchorElement>('.merchant-auth__privacy');
    expect(link?.getAttribute('href')).toBe('/privacidad');
    expect(link?.textContent).toBe(copy.privacyLink);
  });

  it('publishes the demo accounts on sign in and keeps them on sign up', () => {
    const { view } = mount();
    const element = view.querySelector('at-demo-accounts') as AtDemoAccounts | null;
    if (!element) throw new Error('expected the demo accounts card');

    expect(element.getAttribute('title')).toBe(esMX.demoAccounts.title);
    expect(element.getAttribute('lede')).toBe(esMX.demoAccounts.pickLede);
    // The folded control names what it opens (#399), never a vague "Cuentas".
    expect(element.getAttribute('chip-label')).toBe('Cuentas de prueba');
    expect(element.getAttribute('chip-label')).toBe(esMX.demoAccounts.chip);
    expect(element.hasAttribute('pick')).toBe(true);
    expect(element.getAttribute('password')).toBe('al-tiro-demo');
    expect(element.accounts.map((account) => account.email)).toEqual([
      'comprador@al-tiro.mx',
      'demo@al-tiro.mx',
      'revisor@al-tiro.mx',
      'admin@al-tiro.mx',
    ]);
    expect(view.querySelectorAll('at-demo-accounts')).toHaveLength(1);

    switchMode(view);

    // A mode switch re-renders the form but moves the same card; it is never duplicated.
    expect(view.querySelector('at-demo-accounts')).toBe(element);
    expect(view.querySelectorAll('at-demo-accounts')).toHaveLength(1);
  });

  it('fills the sign-in form from a tapped demo account and signs in with one more tap (#393)', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({
      name: 'Comprador demo',
      email: 'comprador@al-tiro.mx',
      password: 'al-tiro-demo',
      role: 'buyer',
    });
    const { view, navigate, services } = withMatchMedia(false, () => mount({ merchantApi }));
    const element = view.querySelector('at-demo-accounts') as AtDemoAccounts | null;
    if (!element) throw new Error('expected the demo accounts card');
    element.collapsed = false;

    withMatchMedia(false, () => element.querySelector<HTMLButtonElement>('.at-demo-accounts__pick')?.click());

    const email = view.querySelector<HTMLInputElement>('input[name="email"]');
    const password = view.querySelector<HTMLInputElement>('input[name="password"]');
    expect(email?.value).toBe('comprador@al-tiro.mx');
    expect(password?.value).toBe('al-tiro-demo');
    // On a phone the card folds so the form is in view, and focus waits on "Entrar".
    expect(element.collapsed).toBe(true);
    expect(document.activeElement).toBe(view.querySelector('form button[type="submit"]'));

    submit(view);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/tiendas', { replace: true }));
    expect(services.merchantSession.load()?.merchant.email).toBe('comprador@al-tiro.mx');
  });

  it('switches a sign-up form to sign in before filling a demo account, and keeps the card open when wide', () => {
    const { view } = withMatchMedia(true, () => mount());
    switchMode(view);
    expect(view.querySelector('input[name="name"]')).not.toBeNull();
    const element = view.querySelector('at-demo-accounts') as AtDemoAccounts | null;
    if (!element) throw new Error('expected the demo accounts card');
    element.collapsed = false;

    withMatchMedia(true, () =>
      element.querySelectorAll<HTMLButtonElement>('.at-demo-accounts__pick')[1]?.click(),
    );

    expect(view.querySelector('h1')?.textContent).toBe(copy.signIn.heading);
    expect(view.querySelector('input[name="name"]')).toBeNull();
    expect(view.querySelector<HTMLInputElement>('input[name="email"]')?.value).toBe('demo@al-tiro.mx');
    expect(view.querySelector<HTMLInputElement>('input[name="password"]')?.value).toBe('al-tiro-demo');
    expect(element.collapsed).toBe(false);
  });

  it.each([false, true] as const)(
    'starts the demo accounts card open by default with matches=%s when nothing is stored (#399)',
    (matches) => {
      withMatchMedia(matches, () => {
        const { view } = mount();
        const element = view.querySelector('at-demo-accounts') as AtDemoAccounts | null;
        if (!element) throw new Error('expected the demo accounts card');
        expect(element.collapsed).toBe(false);
        expect(element.querySelector<HTMLElement>('.at-demo-accounts__card')?.hidden).toBe(false);
        expect(element.querySelector<HTMLElement>('.at-demo-accounts__chip')?.hidden).toBe(true);
      });
    },
  );

  it('places the demo accounts in reading order right after the heading, before the form (#399)', () => {
    const { view } = mount();
    const heading = view.querySelector('h1');
    const accounts = view.querySelector('at-demo-accounts');
    const form = view.querySelector('form');
    const main = view.querySelector('.merchant-auth__main');
    if (!heading || !accounts || !form || !main) throw new Error('expected the login screen');

    // The card is the first thing in the page flow after the band's heading, so a screen reader
    // meets the four accounts before the form and they can never float over it.
    expect(main.firstElementChild).toBe(accounts);
    expect(heading.compareDocumentPosition(accounts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(accounts.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens the demo accounts card from the landing flag even after a stored collapse (#399)', () => {
    const { view, services } = mount();
    const element = view.querySelector('at-demo-accounts') as AtDemoAccounts | null;
    if (!element) throw new Error('expected the demo accounts card');
    const collapse = element.querySelector<HTMLButtonElement>('.at-demo-accounts__collapse');
    const card = element.querySelector<HTMLElement>('.at-demo-accounts__card');
    collapse?.click();
    expect(services.demoAccountsPreference.isCollapsed()).toBe(true);
    expect(card?.hidden).toBe(true);

    // The landing's "Probar la demo" promised the accounts: the flag wins over the stored collapse.
    const forced = document.createElement('at-merchant-auth') as MerchantAuthView;
    forced.context = {
      params: {},
      query: new URLSearchParams('cuentas=abiertas'),
      strings: esMX,
      services,
      navigate: vi.fn(() => Promise.resolve()),
    };
    document.body.replaceChildren(forced);
    const again = forced.querySelector('at-demo-accounts') as AtDemoAccounts | null;
    if (!again) throw new Error('expected the demo accounts card');
    expect(again.collapsed).toBe(false);
    expect(again.querySelector<HTMLElement>('.at-demo-accounts__card')?.hidden).toBe(false);
    // Opening on request is not a new choice: the visitor's stored collapse survives.
    expect(services.demoAccountsPreference.isCollapsed()).toBe(true);
  });

  it('remembers a collapse for the session, across a mode switch and a remount', () => {
    const { view, services } = mount();
    const element = view.querySelector('at-demo-accounts') as AtDemoAccounts | null;
    if (!element) throw new Error('expected the demo accounts card');

    // Establish an explicit choice whichever width default happy-dom applies.
    const chip = element.querySelector<HTMLButtonElement>('.at-demo-accounts__chip');
    const collapse = element.querySelector<HTMLButtonElement>('.at-demo-accounts__collapse');
    if (!element.collapsed) collapse?.click();
    expect(element.collapsed).toBe(true);
    expect(services.demoAccountsPreference.isCollapsed()).toBe(true);

    // Expanding from the chip is also a choice, and the session keeps it.
    chip?.click();
    expect(element.collapsed).toBe(false);
    expect(services.demoAccountsPreference.isCollapsed()).toBe(false);

    collapse?.click();
    expect(element.collapsed).toBe(true);
    expect(services.demoAccountsPreference.isCollapsed()).toBe(true);

    switchMode(view);
    expect(view.querySelector('at-demo-accounts')).toBe(element);
    expect(element.collapsed).toBe(true);

    // A fresh screen on the same session reads the choice, not the width default.
    const remounted = document.createElement('at-merchant-auth') as MerchantAuthView;
    remounted.context = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services,
      navigate: vi.fn(() => Promise.resolve()),
    };
    document.body.replaceChildren(remounted);
    const again = remounted.querySelector('at-demo-accounts') as AtDemoAccounts | null;
    if (!again) throw new Error('expected the demo accounts card');
    expect(again).not.toBe(element);
    expect(again.collapsed).toBe(true);
  });

  it('removes the demo accounts card when the view disconnects', () => {
    const { view } = mount();
    expect(view.querySelector('at-demo-accounts')).not.toBeNull();

    view.remove();

    expect(document.querySelector('at-demo-accounts')).toBeNull();
  });

  it('starts on sign in and offers creating an account', () => {
    const { view } = mount();

    expect(view.querySelector('h1')?.textContent).toBe(copy.signIn.heading);
    expect(view.querySelector('label[for="merchant-auth-email"]')?.textContent).toBe(copy.fields.email);
    expect(view.querySelector('label[for="merchant-auth-password"]')?.textContent).toBe(copy.fields.password);
    expect(view.querySelector('.merchant-auth__submit, .at-button--primary')?.textContent).toBe(
      copy.signIn.submit,
    );
    expect(view.querySelector('.merchant-auth__switch')?.textContent).toBe(copy.switchToSignUp);
  });

  it('switches to sign up with the name field and the longer password hint', () => {
    const { view } = mount();

    switchMode(view);

    expect(view.querySelector('h1')?.textContent).toBe(copy.signUp.heading);
    expect(view.querySelector('input[name="name"]')).not.toBeNull();
    expect(view.textContent).toContain(copy.fields.passwordHint);
    expect(view.querySelector('.at-button--primary')?.textContent).toBe(copy.signUp.submit);
  });

  it('marks the field and keeps the API untouched when the email is wrong', async () => {
    const { view, merchantApi } = mount();
    setValue(view, 'email', 'katia@ejemplo');
    setValue(view, 'password', 'frijoles con pan');

    submit(view);

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-auth__error')?.textContent).toBe(copy.errors.email),
    );
    expect(view.querySelector('input[name="email"]')?.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(view.querySelector('input[name="email"]'));
    expect(merchantApi.signInRequests).toEqual([]);
  });

  it('signs in and continues to the store form', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({ name: 'Katia', email: 'katia@ejemplo.mx', password: 'frijoles con pan' });
    const { view, navigate, services } = mount({ merchantApi });

    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(PATHS.merchantOnboarding, { replace: true }),
    );
    expect(services.merchantSession.load()?.merchant.email).toBe('katia@ejemplo.mx');
  });

  it('creates the account and stores the session', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const { view, navigate, services } = mount({ merchantApi });
    switchMode(view);
    chooseRole(view, 'seller');

    setValue(view, 'name', 'Katia López');
    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(PATHS.merchantOnboarding, { replace: true }),
    );
    expect(services.merchantSession.load()?.merchant.name).toBe('Katia López');
    expect(merchantApi.signUpRequests).toHaveLength(1);
  });

  it('offers the role choice only while creating an account', () => {
    const { view } = mount();
    expect(view.querySelectorAll('input[name="account-role"]')).toHaveLength(0);

    switchMode(view);

    const roles = [...view.querySelectorAll<HTMLInputElement>('input[name="account-role"]')];
    expect(roles.map((input) => input.value)).toEqual(['buyer', 'seller']);
    expect(roles[0]?.checked).toBe(true);
    expect(view.querySelector('.merchant-auth__legend')?.textContent).toBe(copy.role.label);
  });

  it('signs a buyer up and lands on the shopper home, not the store form', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const { view, navigate, services } = mount({ merchantApi });
    switchMode(view);
    chooseRole(view, 'buyer');

    setValue(view, 'name', 'Katia López');
    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/tiendas', { replace: true }));
    expect(services.merchantSession.load()?.merchant.role).toBe('buyer');
  });

  it('returns a buyer to the store they scanned after signing in', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({
      name: 'Katia',
      email: 'katia@ejemplo.mx',
      password: 'frijoles con pan',
      role: 'buyer',
    });
    const { view, navigate } = mount({ merchantApi, query: 'motivo=sesion&volver=%2Fs%2Fdemo' });

    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/s/demo', { replace: true }));
  });

  it('ignores a return address that points to another site', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({
      name: 'Katia',
      email: 'katia@ejemplo.mx',
      password: 'frijoles con pan',
      role: 'buyer',
    });
    const { view, navigate } = mount({
      merchantApi,
      query: 'motivo=sesion&volver=%2F%2Fevil.example',
    });

    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/tiendas', { replace: true }));
  });

  it('ignores a return address that escape the origin through control characters', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({
      name: 'Katia',
      email: 'katia@ejemplo.mx',
      password: 'frijoles con pan',
      role: 'buyer',
    });
    // The URL parser strips the tab, so "/\t//evil.example" would become https://evil.example/.
    const { view, navigate } = mount({
      merchantApi,
      query: 'volver=%2F%09%2F%2Fevil.example',
    });

    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/tiendas', { replace: true }));
  });

  it('does not return the buyer to the login itself (no redirect loop)', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({
      name: 'Katia',
      email: 'katia@ejemplo.mx',
      password: 'frijoles con pan',
      role: 'buyer',
    });
    const { view, navigate } = mount({ merchantApi, query: 'volver=%2Fentrar' });

    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/tiendas', { replace: true }));
  });

  it('shows the form instead of auto-forwarding when the address says the session ended', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, setup.services);
    const view = document.createElement('at-merchant-auth') as MerchantAuthView;
    const navigate = vi.fn(() => Promise.resolve());
    view.context = {
      params: {},
      query: new URLSearchParams('motivo=sesion&volver=%2Falta'),
      strings: esMX,
      services: setup.services,
      navigate,
    };
    document.body.replaceChildren(view);

    // The hint can outlive its cookie: re-authenticating is the only correct next step.
    expect(navigate).not.toHaveBeenCalled();
    expect(view.querySelector('form')).not.toBeNull();
    expect(view.textContent).toContain(copy.sessionEnded);
  });

  it('explains a taken email and focuses it', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({ name: 'Katia', email: 'katia@ejemplo.mx', password: 'frijoles con pan' });
    const { view } = mount({ merchantApi });
    switchMode(view);

    setValue(view, 'name', 'Otra Katia');
    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'otra frase larga');
    submit(view);

    await vi.waitFor(() =>
      expect(text(view, 'at-error-state .at-error__heading')).toBe(copy.errors.emailTaken.title),
    );
    expect(view.querySelector('input[name="email"]')?.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(view.querySelector('input[name="email"]'));
  });

  it('never says which half of a wrong sign-in was wrong', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({ name: 'Katia', email: 'katia@ejemplo.mx', password: 'frijoles con pan' });
    const { view, navigate } = mount({ merchantApi });

    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'otra frase larga');
    submit(view);

    await vi.waitFor(() =>
      expect(text(view, 'at-error-state .at-error__heading')).toBe(copy.errors.invalidCredentials.title),
    );
    expect(view.querySelector('input[name="email"]')?.getAttribute('aria-invalid')).toBe('true');
    expect(view.querySelector('input[name="password"]')?.getAttribute('aria-invalid')).toBe('true');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('reports no connection without losing the typed values', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({ name: 'Katia', email: 'katia@ejemplo.mx', password: 'frijoles con pan' });
    const { view } = mount({ merchantApi });
    merchantApi.fail = 'network-unavailable';

    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() =>
      expect(text(view, 'at-error-state .at-error__heading')).toBe(copy.errors.offline.title),
    );
    // A failure to reach the API is not the merchant's fields.
    expect(view.querySelector('.merchant-auth__error')?.textContent).toBe('');
    expect(view.querySelector<HTMLInputElement>('input[name="email"]')?.value).toBe('katia@ejemplo.mx');
  });

  it('explains a rate limit calmly, keeps the typed values and leaves the form usable', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({ name: 'Katia', email: 'katia@ejemplo.mx', password: 'frijoles con pan' });
    const { view } = mount({ merchantApi });
    merchantApi.fail = 'rate-limited';

    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() =>
      expect(text(view, 'at-error-state .at-error__heading')).toBe(copy.errors.rateLimited.title),
    );
    const email = view.querySelector<HTMLInputElement>('input[name="email"]');
    const password = view.querySelector<HTMLInputElement>('input[name="password"]');
    // What they typed survives: the next attempt does not start from scratch.
    expect(email?.value).toBe('katia@ejemplo.mx');
    expect(password?.value).toBe('frijoles con pan');
    // The credentials are not the problem, so no field is marked invalid.
    expect(email?.getAttribute('aria-invalid')).toBeNull();
    expect(password?.getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(view.querySelector('at-error-state .at-error__heading'));
    expect(view.querySelector<HTMLButtonElement>('.at-button--primary')?.disabled).toBe(false);
  });

  it('gives the same rate-limit answer when creating the account', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const { view } = mount({ merchantApi });
    switchMode(view);
    merchantApi.fail = 'rate-limited';

    setValue(view, 'name', 'Katia López');
    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);

    await vi.waitFor(() =>
      expect(text(view, 'at-error-state .at-error__heading')).toBe(copy.errors.rateLimited.title),
    );
    expect(view.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe('Katia López');
    expect(view.querySelector('form')).not.toBeNull();
  });

  it('says why the merchant is signing in again after an expired session', () => {
    const { view } = mount({ query: 'motivo=sesion' });
    expect(view.textContent).toContain(copy.sessionEnded);
  });

  it('continues straight to the store form when a session already exists', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, setup.services);
    const view = document.createElement('at-merchant-auth') as MerchantAuthView;
    const navigate = vi.fn(() => Promise.resolve());
    view.context = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services: setup.services,
      navigate,
    };
    document.body.replaceChildren(view);

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(PATHS.merchantOnboarding, { replace: true }),
    );
  });

  it('can show the password to help someone typing it on a phone', () => {
    const { view } = mount();
    const input = view.querySelector<HTMLInputElement>('input[name="password"]');
    expect(input?.type).toBe('password');

    view.querySelector<HTMLButtonElement>('.merchant-auth__reveal')?.click();

    expect(input?.type).toBe('text');
    expect(view.querySelector('.merchant-auth__reveal')?.getAttribute('aria-pressed')).toBe('true');
    expect(view.querySelector('.merchant-auth__reveal')?.textContent).toBe(copy.fields.hidePassword);
  });
});

describe('merchant auth with Google', () => {
  const SCRIPTED_TOKEN = 'google-id-token-katia';
  const googleMessage = (view: HTMLElement): HTMLElement | null =>
    view.querySelector<HTMLElement>('.merchant-auth__google-message');

  /** The fake API with the identity the fake provider will assert. */
  const googleMerchantApi = (): InMemoryMerchantApi =>
    new InMemoryMerchantApi({
      googleAccounts: {
        [SCRIPTED_TOKEN]: { name: 'Katia López', email: 'katia@ejemplo.mx' },
      },
    });

  it('shows Google above the email form with a divider and keeps the password fallback', async () => {
    const google = new FakeGoogleSignIn();
    const { view } = mount({ googleSignIn: google });

    await vi.waitFor(() => expect(google.mountCount).toBe(1));
    expect(view.querySelector('.merchant-auth__google')?.getAttribute('aria-label')).toBe(copy.google.label);
    expect(view.querySelector('.merchant-auth__divider')?.textContent).toBe(copy.google.divider);
    expect(google.container).toBe(view.querySelector('.merchant-auth__google-slot'));
    // Google, divider, then the form: the button never replaces the fallback. The privacy
    // notice link closes the screen (#118).
    const content = view.querySelector('.merchant-auth__content');
    expect([...(content?.children ?? [])].map((node) => node.className)).toEqual([
      'merchant-auth__google',
      'merchant-auth__divider',
      'merchant-auth__form',
      'merchant-auth__privacy',
    ]);
    expect(view.querySelector('label[for="merchant-auth-email"]')?.textContent).toBe(copy.fields.email);
    expect(view.querySelector('label[for="merchant-auth-password"]')?.textContent).toBe(copy.fields.password);
  });

  it('shows no Google UI at all without a client id', () => {
    const { view } = mount();

    expect(view.querySelector('.merchant-auth__google')).toBeNull();
    expect(view.querySelector('.merchant-auth__divider')).toBeNull();
    // The screen is exactly the one password merchants already know.
    expect(view.querySelector('h1')?.textContent).toBe(copy.signIn.heading);
    expect(view.querySelector('input[name="email"]')).not.toBeNull();
    expect(view.querySelector('.at-button--primary')?.textContent).toBe(copy.signIn.submit);
  });

  it('signs the merchant in with a Google credential and continues to the store form', async () => {
    const google = new FakeGoogleSignIn({ idToken: SCRIPTED_TOKEN });
    const merchantApi = googleMerchantApi();
    const { navigate, services } = mount({ merchantApi, googleSignIn: google });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    google.signIn();

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(PATHS.merchantOnboarding, { replace: true }),
    );
    expect(services.merchantSession.load()?.merchant.email).toBe('katia@ejemplo.mx');
    // No shopper destination and the sign-in form: the login keeps the seller default (#301).
    expect(merchantApi.googleSignInRequests).toEqual([{ idToken: SCRIPTED_TOKEN, role: 'seller' }]);
  });

  it('creates a buyer and returns to the store when Google is used from a store door (#301)', async () => {
    const google = new FakeGoogleSignIn({ idToken: SCRIPTED_TOKEN });
    const merchantApi = googleMerchantApi();
    const { navigate, services } = mount({
      merchantApi,
      googleSignIn: google,
      query: 'volver=%2Fs%2Fkatia',
    });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    google.signIn();

    // The shopper route is what makes this a buyer: it is sent with the token and honoured after.
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/s/katia', { replace: true }));
    expect(merchantApi.googleSignInRequests).toEqual([{ idToken: SCRIPTED_TOKEN, role: 'buyer' }]);
    expect(services.merchantSession.load()?.merchant.role).toBe('buyer');
  });

  it('keeps the seller default when the return path is not a shopper route (#301)', async () => {
    const google = new FakeGoogleSignIn({ idToken: SCRIPTED_TOKEN });
    const merchantApi = googleMerchantApi();
    const { navigate, services } = mount({
      merchantApi,
      googleSignIn: google,
      query: 'volver=%2Falta',
    });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    google.signIn();

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(PATHS.merchantOnboarding, { replace: true }),
    );
    expect(merchantApi.googleSignInRequests).toEqual([{ idToken: SCRIPTED_TOKEN, role: 'seller' }]);
    expect(services.merchantSession.load()?.merchant.role).toBe('seller');
  });

  it('explains that the Google button could not load and leaves the password form working', async () => {
    const google = new FakeGoogleSignIn();
    const { view } = mount({ googleSignIn: google });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    google.fail();

    await vi.waitFor(() =>
      expect(googleMessage(view)?.textContent).toBe(copy.google.errors.scriptUnavailable),
    );
    // The broken button is removed; the message says what to do instead.
    expect(view.querySelector('.merchant-auth__google-slot')?.hasAttribute('hidden')).toBe(true);
    setValue(view, 'email', 'katia@ejemplo');
    setValue(view, 'password', 'frijoles con pan');
    submit(view);
    await vi.waitFor(() =>
      expect(view.querySelector('#merchant-auth-error')?.textContent).toBe(copy.errors.email),
    );
  });

  it('treats a closed Google window as a neutral note, not an error', async () => {
    const google = new FakeGoogleSignIn();
    const { view, navigate } = mount({ googleSignIn: google });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    google.cancel();

    await vi.waitFor(() => expect(googleMessage(view)?.textContent).toBe(copy.google.errors.cancelled));
    const message = googleMessage(view);
    expect(message?.className).toContain('merchant-auth__notice');
    expect(message?.getAttribute('role')).toBe('status');
    // Announced politely (it is a status region), and nothing is marked invalid: nothing failed.
    expect(view.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says Google could not confirm the account when the API rejects the token', async () => {
    const google = new FakeGoogleSignIn({ idToken: 'forged-token' });
    const merchantApi = new InMemoryMerchantApi();
    const { view, navigate, services } = mount({ merchantApi, googleSignIn: google });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    google.signIn();

    await vi.waitFor(() => expect(googleMessage(view)?.textContent).toBe(copy.google.errors.invalidToken));
    expect(services.merchantSession.load()).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('explains an unavailable Google service without blocking the password fallback', async () => {
    const google = new FakeGoogleSignIn({ idToken: SCRIPTED_TOKEN });
    const merchantApi = googleMerchantApi();
    merchantApi.googleUnavailable = true;
    const { view } = mount({ merchantApi, googleSignIn: google });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    google.signIn();

    await vi.waitFor(() =>
      expect(googleMessage(view)?.textContent).toBe(copy.google.errors.providerUnavailable),
    );
    expect(view.querySelector('input[name="password"]')).not.toBeNull();
  });

  it('tells the merchant a password account owns that Google email and moves them to it', async () => {
    const token = googleJwt('katia@ejemplo.mx');
    const merchantApi = googleMerchantApi();
    await merchantApi.signUp({
      name: 'Katia López',
      email: 'katia@ejemplo.mx',
      password: 'frijoles con pan',
    });
    merchantApi.scriptGoogleAccount(token, { name: 'Katia desde Google', email: 'katia@ejemplo.mx' });
    const google = new FakeGoogleSignIn({ idToken: token });
    const { view, navigate, services } = mount({ merchantApi, googleSignIn: google });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    google.signIn();

    await vi.waitFor(() =>
      expect(googleMessage(view)?.textContent).toContain(copy.google.errors.accountRequiresPassword),
    );
    // Google opened nothing: no session, no navigation to the store form.
    expect(services.merchantSession.load()).toBeNull();
    expect(navigate).not.toHaveBeenCalled();

    // The message names and offers the next step: use the password of that account.
    const action = view.querySelector<HTMLButtonElement>('.merchant-auth__google-action');
    expect(action?.textContent).toBe(copy.google.usePassword);
    action?.click();
    await vi.waitFor(() => expect(view.querySelector('h1')?.textContent).toBe(copy.signIn.heading));
    // The address Google verified is prefilled as a hint; the password is the missing piece.
    expect(view.querySelector<HTMLInputElement>('input[name="email"]')?.value).toBe('katia@ejemplo.mx');
    expect(view.querySelector<HTMLInputElement>('input[name="password"]')).toBe(document.activeElement);
  });

  it('explains a Google rate limit and keeps what the merchant typed in the form', async () => {
    const google = new FakeGoogleSignIn({ idToken: SCRIPTED_TOKEN });
    const merchantApi = googleMerchantApi();
    merchantApi.fail = 'rate-limited';
    const { view } = mount({ merchantApi, googleSignIn: google });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));
    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');

    google.signIn();

    await vi.waitFor(() => expect(googleMessage(view)?.textContent).toBe(copy.google.errors.rateLimited));
    // What they typed survives: the fallback does not start from scratch.
    expect(view.querySelector<HTMLInputElement>('input[name="email"]')?.value).toBe('katia@ejemplo.mx');
    expect(view.querySelector<HTMLInputElement>('input[name="password"]')?.value).toBe('frijoles con pan');
    // The credentials are not the problem, so no field is marked invalid.
    expect(view.querySelector('input[name="email"]')?.getAttribute('aria-invalid')).toBeNull();
    expect(view.querySelector<HTMLButtonElement>('.at-button--primary')?.disabled).toBe(false);
  });

  it('reports no connection for a Google attempt', async () => {
    const google = new FakeGoogleSignIn({ idToken: SCRIPTED_TOKEN });
    const merchantApi = googleMerchantApi();
    merchantApi.fail = 'network-unavailable';
    const { view } = mount({ merchantApi, googleSignIn: google });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    google.signIn();

    await vi.waitFor(() => expect(googleMessage(view)?.textContent).toBe(copy.google.errors.offline));
  });

  it('still signs in with the password form while Google is available', async () => {
    const merchantApi = new InMemoryMerchantApi();
    await merchantApi.signUp({
      name: 'Katia',
      email: 'katia@ejemplo.mx',
      password: 'frijoles con pan',
    });
    const { view, navigate } = mount({
      merchantApi,
      googleSignIn: new FakeGoogleSignIn(),
    });
    setValue(view, 'email', 'katia@ejemplo.mx');
    setValue(view, 'password', 'frijoles con pan');

    submit(view);

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(PATHS.merchantOnboarding, { replace: true }),
    );
  });

  it('mounts Google once across re-renders and cleans it up when the view disconnects', async () => {
    const google = new FakeGoogleSignIn();
    const { view } = mount({ googleSignIn: google });
    await vi.waitFor(() => expect(google.mountCount).toBe(1));

    switchMode(view);
    switchMode(view);
    submit(view);
    await vi.waitFor(() =>
      expect(view.querySelector('#merchant-auth-error')?.textContent).toBe(copy.errors.email),
    );

    // Errors and mode switches re-render the form, never the provider's button.
    expect(google.mountCount).toBe(1);
    expect(view.querySelectorAll('.merchant-auth__google-slot')).toHaveLength(1);

    view.remove();
    expect(google.cleanupCount).toBe(1);
  });
});
