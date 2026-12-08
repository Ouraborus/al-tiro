import { expect, type Page } from '@playwright/test';

/**
 * A unique merchant email and store name per test: the E2E API keeps accounts in memory for the
 * whole run, so fixed values would collide between parallel workers or test retries.
 */
export const uniqueSuffix = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** The password every E2E merchant signs up with (`signUpMerchant` uses it too). */
export const MERCHANT_PASSWORD = 'frijoles con pan';

/** The one login's heading, shared by every role (ADR-0020). */
const LOGIN_HEADING = 'Entra a Al Tiro';

/**
 * Signs a new seller up through the one login (`/entrar`) and lands on the store form.
 *
 * `/alta` gates the store form behind the account, so a visitor is sent to `/entrar` first. Sign-up
 * asks how the account will be used: selling is chosen explicitly, because a buyer's home is the
 * shopper side and never the onboarding screen (ADR-0020).
 */
export const signUpMerchant = async (page: Page, email: string): Promise<void> => {
  await page.goto('/alta');
  // No session: the router sends the visitor to the unified login with the way back to `/alta`.
  await expect(page).toHaveURL(/\/entrar\?motivo=sesion&volver=%2Falta$/);
  await expect(page.getByRole('heading', { level: 1, name: LOGIN_HEADING })).toBeVisible();

  await page.getByRole('button', { name: 'Todavía no tengo cuenta' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Crea tu cuenta' })).toBeVisible();

  // The role choice is part of signing up: a seller gets the store screens, a buyer the shopper
  // home. The E2E merchant is a seller, so the radio is chosen before creating the account.
  await page.locator('input[name="account-role"][value="seller"]').check();
  await page.getByLabel('Tu nombre').fill('Katia López');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(MERCHANT_PASSWORD);
  await page.getByRole('button', { name: 'Crear mi cuenta' }).click();

  await expect(page).toHaveURL(/\/alta$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();
};

/** Fills the store form and waits for the entry QR. Returns the entry code shown on screen. */
export const createStore = async (
  page: Page,
  name: string,
  branch: string | null = 'Centro',
): Promise<string> => {
  await page.getByLabel('Nombre de la tienda').fill(name);
  if (branch !== null) await page.getByLabel('Sucursal (opcional)').fill(branch);
  await page.getByRole('button', { name: 'Crear mi tienda' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Tu tienda está lista' })).toBeFocused();
  const code = await page.locator('.onboarding__code-value').innerText();
  await expect(page.locator('.onboarding__qr')).toHaveAttribute('role', 'img');
  return code;
};

/**
 * Signs an existing seller in from a device with no state (a fresh browser context): `/alta`
 * gates the screens behind the account, so this is what a returning owner does on a new phone.
 */
export const signInMerchant = async (page: Page, email: string): Promise<void> => {
  await page.goto('/alta');
  await expect(page).toHaveURL(/\/entrar\?motivo=sesion&volver=%2Falta$/);
  await expect(page.getByRole('heading', { level: 1, name: LOGIN_HEADING })).toBeVisible();

  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(MERCHANT_PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page).toHaveURL(/\/alta$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();
};
