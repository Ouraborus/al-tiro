import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * The floating demo accounts on the one login (#383), at the reference phone size. They start
 * collapsed, expand into copy buttons, and the copied values are exactly what the form needs.
 * The published accounts exist because the test API runs with `SEED_DEMO_SALES=true`.
 */

const BUYER_EMAIL = 'comprador@al-tiro.mx';
const PASSWORD = 'al-tiro-demo';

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

/** Reads the clipboard until the browser has finished the asynchronous write. */
const expectClipboard = async (page: Page, value: string): Promise<void> => {
  await expect.poll(async () => page.evaluate(() => navigator.clipboard.readText())).toBe(value);
};

test('the demo accounts expand on the phone, copy the buyer and the password, and sign in', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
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

  // Expand and copy the buyer email.
  await chip.click();
  await expect(card).toBeVisible();
  await expect(card).toContainText('Prueba la demo');
  await expect(card).toContainText('Toca un correo o la contraseña para copiarlo.');

  await accounts.getByRole('button', { name: `Copiar el correo del Comprador: ${BUYER_EMAIL}` }).click();
  await expectClipboard(page, BUYER_EMAIL);

  // Copy the shared password with the same one tap.
  await accounts.getByRole('button', { name: `Copiar la contraseña: ${PASSWORD}` }).click();
  await expectClipboard(page, PASSWORD);

  // Collapse again so the form is clear, then paste the copied values and sign in.
  await accounts.getByRole('button', { name: 'Ocultar las cuentas' }).click();
  await expect(card).toBeHidden();
  await email.fill(BUYER_EMAIL);
  await password.fill(PASSWORD);
  await submit.click();

  await expect(page).not.toHaveURL(/\/entrar/);
  await expect(page).toHaveURL(/\/tiendas$/);
});
