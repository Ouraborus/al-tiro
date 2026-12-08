import { expect, test } from '@playwright/test';
import { signInBuyer, signInReviewer } from './support/roles';

/**
 * The reviewer side of the one login (ADR-0020). `/staff` no longer shows the PIN form to a
 * reviewer: the account session proves the role and the API resolves the store the reviewer
 * verifies at. The legacy store-code + PIN flow is a deprecated fallback for a counter device
 * with no account, and the router guard now sends every visitor to `/entrar` before `/staff`
 * can mount, so that form is not reachable from the app anymore (its API route and token are
 * still covered by the API integration tests).
 */
test('a reviewer signs in with the account and reaches the verification screen', async ({ page }) => {
  await signInReviewer(page);
  await expect(page).toHaveURL(/\/staff$/);

  // The store comes from the account session, never from a PIN or a typed store code.
  await expect(
    page.getByRole('heading', { level: 1, name: 'Personal de apoyo · Súper Al Tiro Demo' }),
  ).toBeFocused();
  await expect(page.getByLabel('PIN', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Código de tienda')).toHaveCount(0);

  await page.getByRole('link', { name: /Verificar comprobante/ }).click();
  await expect(page).toHaveURL(/\/staff\/verificar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el comprobante' })).toBeVisible();
  // The fake camera shows a test pattern: the screen stays scanning and says so.
  await expect(page.getByText('Buscando el QR')).toBeVisible();
});

test('the reviewer session survives a reload and one sign out closes the account too', async ({ page }) => {
  await signInReviewer(page);
  await expect(page.getByRole('heading', { level: 1, name: /Personal de apoyo/ })).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Personal de apoyo · Súper Al Tiro Demo' }),
  ).toBeVisible();

  // One login, one sign-out: leaving the staff screens ends the account session (ADR-0020).
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('al-tiro:merchant-session'))).toBeNull();

  // The guard now sends the device to the login, with the reason.
  await page.goto('/staff');
  await expect(page).toHaveURL(/\/entrar\?motivo=sesion&volver=%2Fstaff$/);
});

test('a buyer cannot open the reviewer screens', async ({ page }) => {
  await signInBuyer(page);
  await page.goto('/staff');
  // The router sends the buyer to their own home instead of a screen their role cannot use.
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/staff/verificar');
  await expect(page).toHaveURL(/\/$/);
});

test('a guarded staff screen sends a visitor to the login, saying why', async ({ page }) => {
  await page.goto('/staff/verificar');

  await expect(page).toHaveURL(/\/entrar\?motivo=sesion&volver=%2Fstaff%2Fverificar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await expect(page.getByText('Tu sesión terminó. Entra de nuevo para seguir donde ibas.')).toBeVisible();
});
