import { expect, test, type Locator } from '@playwright/test';

/**
 * The floating demo accounts on the one login (#383), at the reference phone size. They start
 * collapsed, expand into one button per account, and a tap fills the sign-in form (#393).
 * The published accounts exist because the test API runs with `SEED_DEMO_SALES=true`.
 */

const BUYER_EMAIL = 'comprador@al-tiro.mx';
const PASSWORD = 'al-tiro-demo';
const PICK_BUYER = `Comprador: ${BUYER_EMAIL}. Llenar el acceso con esta cuenta`;

/** The two boxes share at least one pixel. */
const overlaps = async (a: Locator, b: Locator): Promise<boolean> => {
  const [first, second] = [await a.boundingBox(), await b.boundingBox()];
  if (!first || !second) return false;
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
};

test('a tapped demo account fills the login on the phone, and one more tap signs in', async ({ page }) => {
  await page.goto('/entrar');
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  const accounts = page.locator('at-demo-accounts');
  const chip = accounts.getByRole('button', { name: /^Cuentas/ });
  const card = accounts.locator('.at-demo-accounts__card');

  // Collapsed by default below 48rem: the chip is visible and the card is not.
  await expect(chip).toBeVisible();
  await expect(card).toBeHidden();
  const chipBox = await chip.boundingBox();
  expect(chipBox?.height ?? 0).toBeGreaterThanOrEqual(44);

  // The chip stays out of the way of everything the merchant has to fill in.
  const email = page.getByLabel('Correo electrónico');
  const password = page.getByLabel('Contraseña', { exact: true });
  const submit = page.getByRole('button', { name: 'Entrar' });
  expect(await overlaps(chip, email)).toBe(false);
  expect(await overlaps(chip, password)).toBe(false);
  expect(await overlaps(chip, submit)).toBe(false);

  // Expand: every account is one thumb-sized button, and no password needs copying.
  await chip.click();
  await expect(card).toBeVisible();
  await expect(card).toContainText('Prueba la demo');
  await expect(card).toContainText('Toca una cuenta y llenamos el correo y la contraseña por ti.');
  await expect(accounts.locator('.at-demo-accounts__password')).toBeHidden();
  const buyer = accounts.getByRole('button', { name: PICK_BUYER });
  const buyerBox = await buyer.boundingBox();
  expect(buyerBox?.height ?? 0).toBeGreaterThanOrEqual(44);

  // One tap fills both fields, folds the card out of the way and leaves focus on "Entrar".
  await buyer.click();
  await expect(email).toHaveValue(BUYER_EMAIL);
  await expect(password).toHaveValue(PASSWORD);
  await expect(card).toBeHidden();
  await expect(submit).toBeFocused();
  await expect(accounts.getByRole('status')).toHaveText(
    'Listo, llenamos la cuenta del Comprador. Toca Entrar.',
  );

  await submit.click();
  await expect(page).not.toHaveURL(/\/entrar/);
  await expect(page).toHaveURL(/\/tiendas$/);
});

test('a demo account picked from the sign-up form moves it to sign in first', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Todavía no tengo cuenta' }).click();
  await expect(page.getByLabel('Nombre')).toBeVisible();

  const accounts = page.locator('at-demo-accounts');
  await accounts.getByRole('button', { name: /^Cuentas/ }).click();
  await accounts.getByRole('button', { name: /^Vendedor: demo@al-tiro\.mx/ }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await expect(page.getByLabel('Nombre')).toHaveCount(0);
  await expect(page.getByLabel('Correo electrónico')).toHaveValue('demo@al-tiro.mx');
  await expect(page.getByLabel('Contraseña', { exact: true })).toHaveValue(PASSWORD);
});
