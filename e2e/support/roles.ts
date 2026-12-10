import { expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Signing in as each of the four roles (ADR-0020). The PWA has one login (`/entrar`) and the
 * account's stored role decides the home screen (buyer `/`, seller `/alta`, reviewer `/staff`,
 * admin `/admin`) and the menu. Every journey starts with one of these helpers.
 *
 * They are **idempotent**: if the page already holds a session for the role that is asked for,
 * nothing is typed. A session for another role is signed out first, the way a person would.
 *
 * The demonstration accounts are published on purpose; the source of truth is
 * `apps/api/src/main/seed/demo-sales.ts` and docs/OPERATIONS.md. They exist when the API runs
 * with `SEED_DEMO_SALES=true`, which the `mobile-360` webServer enables. The `security-headers`
 * origin does not seed them, so a journey there signs a fresh buyer up (see `signUpBuyer`).
 */
export const DEMO_PASSWORD = 'al-tiro-demo';

/** The fake-mode API origin the Playwright webServer starts (playwright.config.ts). */
const API_ORIGIN = 'http://localhost:3000';

export const DEMO_ACCOUNTS = {
  buyer: { email: 'comprador@al-tiro.mx' },
  seller: { email: 'demo@al-tiro.mx' },
  reviewer: { email: 'revisor@al-tiro.mx' },
  admin: { email: 'admin@al-tiro.mx' },
} as const;

export type AccountRole = keyof typeof DEMO_ACCOUNTS;

/** The display hint `services/merchant-session.ts` keeps in `localStorage` (never a credential). */
const SESSION_KEY = 'al-tiro:merchant-session';

/** The heading of the one login for every role (`i18n/es-MX/merchant.ts`). */
const LOGIN_HEADING = 'Entra a Al Tiro';

export const loginHeading = (page: Page) => page.getByRole('heading', { level: 1, name: LOGIN_HEADING });

/**
 * The role of the account this page is signed in as, from the display hint. `null` when there is
 * no session (or the page has no storage yet). The hint is the same one the router guard reads.
 */
export const accountRole = async (page: Page): Promise<AccountRole | null> =>
  page.evaluate((key) => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? 'null') as {
        merchant?: { role?: unknown };
      } | null;
      const role = stored?.merchant?.role;
      return role === 'buyer' || role === 'seller' || role === 'reviewer' || role === 'admin' ? role : null;
    } catch {
      return null;
    }
  }, SESSION_KEY);

/** Fills the visible login form and submits it, then waits to leave `/entrar`. */
const submitSignIn = async (page: Page, email: string, password: string): Promise<void> => {
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  // The account view leaves /entrar for the role home (or the buyer's `volver`) once the API
  // accepted the credentials; a failed sign-in would keep the form and the test here.
  await expect(page).not.toHaveURL(/\/entrar/);
};

/** Signs the current account out from the app menu, wherever the page is. */
export const signOut = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Abrir el menú' }).click();
  const menu = page.getByRole('dialog', { name: 'Menú' });
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(loginHeading(page)).toBeVisible();
};

/**
 * Ensures the page is signed in as `email`. With `role`, the session must be that role's: another
 * role is signed out first (one account, one role per device).
 */
export const signInAs = async (page: Page, email: string, role?: AccountRole): Promise<void> => {
  const current = await accountRole(page);
  if (current !== null) {
    if (role === undefined || current === role) return;
    await signOut(page);
  }
  await page.goto('/entrar');
  await expect(loginHeading(page)).toBeVisible();
  await submitSignIn(page, email, DEMO_PASSWORD);
  if (role !== undefined) await expect.poll(() => accountRole(page)).toBe(role);
};

export const signInBuyer = (page: Page): Promise<void> => signInAs(page, DEMO_ACCOUNTS.buyer.email, 'buyer');

export const signInSeller = (page: Page): Promise<void> =>
  signInAs(page, DEMO_ACCOUNTS.seller.email, 'seller');

export const signInReviewer = (page: Page): Promise<void> =>
  signInAs(page, DEMO_ACCOUNTS.reviewer.email, 'reviewer');

export const signInAdmin = (page: Page): Promise<void> => signInAs(page, DEMO_ACCOUNTS.admin.email, 'admin');

/**
 * Creates a fresh buyer account through the one login (the only way to get a buyer on an origin
 * that does not seed the demonstration accounts, like the `security-headers` one). Lands on `/`.
 */
export const signUpBuyer = async (page: Page, email: string, name = 'Compradora E2E'): Promise<void> => {
  await page.goto('/entrar');
  await expect(loginHeading(page)).toBeVisible();

  await page.getByRole('button', { name: 'Todavía no tengo cuenta' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Crea tu cuenta' })).toBeVisible();

  await page.getByLabel('Tu nombre').fill(name);
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(DEMO_PASSWORD);
  // Choosing a role is part of signing up (ADR-0020); buyer is the default, chosen explicitly.
  await page.locator('input[name="account-role"][value="buyer"]').check();
  await page.getByRole('button', { name: 'Crear mi cuenta' }).click();

  // The buyer's home is the store directory at /tiendas (`ROLE_HOME.buyer`, #362); `/` is the
  // public presentation screen now.
  await expect(page).toHaveURL(/\/tiendas$/);
  await expect.poll(() => accountRole(page)).toBe('buyer');
};

/**
 * Signs the published reviewer in over the API and returns its account bearer token, the only
 * credential the `/v1/staff/*` endpoints accept (ADR-0020): there is no staff token or PIN.
 */
export const signInReviewerApi = async (request: APIRequestContext): Promise<string> => {
  const response = await request.post(`${API_ORIGIN}/v1/merchant/sessions`, {
    data: { email: DEMO_ACCOUNTS.reviewer.email, password: DEMO_PASSWORD },
  });
  expect(response.ok(), `reviewer API sign-in failed (${response.status()})`).toBe(true);
  const session = (await response.json()) as { token: string };
  return session.token;
};

/**
 * Opens a store from its entry code, the way the door QR does. A visitor is sent to the one
 * login first (with `volver` pointing back here), so this resolves the buyer sign-in and then
 * waits for the scanner: scanning a store's QR as a signed-in buyer goes straight into scan mode
 * (#341), with no intermediate tap.
 */
export const enterStore = async (page: Page, code: string): Promise<void> => {
  await page.goto(`/s/${encodeURIComponent(code)}`);
  // Either the buyer already has a session (the entry opens) or the guard sends them to /entrar.
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading.first()).toBeVisible();
  if ((await page.getByRole('heading', { level: 1, name: LOGIN_HEADING }).count()) > 0) {
    await submitSignIn(page, DEMO_ACCOUNTS.buyer.email, DEMO_PASSWORD);
  }
  await expect(page).toHaveURL(/\/escanear$/);
};

/** The heading the scanner shows once the store QR dropped the buyer into scan mode (#341). */
export const scannerHeading = (page: Page) =>
  page.getByRole('heading', { level: 1, name: 'Escanea tus productos' });
