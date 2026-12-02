import { expect, test, type Page } from '@playwright/test';

const signIn = async (page: Page, pin: string) => {
  await page.getByLabel('Código de tienda').fill('demo');
  await page.getByLabel('PIN', { exact: true }).fill(pin);
  await page.getByRole('button', { name: 'Entrar' }).click();
};

test('staff sign in with the store PIN and reach the verification screen', async ({ page }) => {
  await page.goto('/staff');
  await expect(page.getByRole('heading', { level: 1, name: 'Entra como personal' })).toBeVisible();
  await expect(page.getByLabel('PIN', { exact: true })).toHaveAttribute('inputmode', 'numeric');

  // A wrong PIN says what to fix and keeps the form, without saying which half was wrong.
  await signIn(page, '0000');
  await expect(page.locator('.staff-shell__error')).toHaveText(
    'Ese código o PIN no coinciden. Revísalos y vuelve a intentar.',
  );
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeEnabled();

  await signIn(page, '4821');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Personal de apoyo · Súper Al Tiro Demo' }),
  ).toBeFocused();

  await page.getByRole('link', { name: /Verificar comprobante/ }).click();
  await expect(page).toHaveURL(/\/staff\/verificar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el comprobante' })).toBeVisible();
  // The fake camera shows a test pattern: the screen stays scanning and says so.
  await expect(page.getByText('Buscando el QR')).toBeVisible();
});

test('the staff session survives a reload and ends with sign out', async ({ page }) => {
  await page.goto('/staff');
  await signIn(page, '4821');
  await expect(page.getByRole('heading', { level: 1, name: /Personal de apoyo/ })).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Personal de apoyo · Súper Al Tiro Demo' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Entra como personal' })).toBeVisible();
});

test('the verification screen asks staff to sign in when there is no session', async ({ page }) => {
  await page.goto('/staff/verificar');

  await expect(page.getByRole('heading', { level: 2, name: 'Tu sesión terminó' })).toBeVisible();
  await page.getByRole('link', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/staff$/);
});
