import { expect, test, type Locator } from '@playwright/test';
import { expectNoHorizontalOverflow } from './support/layout';

/**
 * The four published demo accounts on the one login (#383, #399), at the reference phone size.
 * They are in the page flow right after the heading and open by default; a tap fills the sign-in
 * form (#393). Folding the card leaves a 44 px "Cuentas de prueba" chip in the same place, never a
 * floating control over the form. The published accounts exist because the test API runs with
 * `SEED_DEMO_SALES=true`.
 */

const BUYER_EMAIL = 'comprador@al-tiro.mx';
const PASSWORD = 'al-tiro-demo';
const PICK_BUYER = `Comprador: ${BUYER_EMAIL}. Llenar el acceso con esta cuenta`;
const ACCOUNTS_PREFERENCE_KEY = 'al-tiro-staff:demo-accounts-collapsed';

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

/** The element is positioned in the page flow, not floating over it. */
const position = (locator: Locator): Promise<string> =>
  locator.evaluate((node) => getComputedStyle(node).position);

test('the phone shows the four accounts in the flow, open by default, and one tap fills the login', async ({
  page,
}) => {
  await page.goto('/entrar');
  const heading = page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' });
  await expect(heading).toBeVisible();

  const accounts = page.locator('at-demo-accounts');
  const card = accounts.locator('.at-demo-accounts__card');
  const chip = accounts.locator('.at-demo-accounts__chip');

  // Open by default and in the page flow: no tap and no floating chip to find first (#399).
  await expect(card).toBeVisible();
  await expect(chip).toBeHidden();
  await expect(card).toContainText('Prueba la demo');
  await expect(card).toContainText('Toca una cuenta y llenamos el correo y la contraseña por ti.');
  await expect(accounts.locator('.at-demo-accounts__password')).toBeHidden();
  expect(await position(accounts)).toBe('static');

  // Reading order and layout: the card is after the heading and before the form.
  const accountsBox = await accounts.boundingBox();
  const headingBox = await heading.boundingBox();
  const formBox = await page.locator('.merchant-auth__form').boundingBox();
  if (!accountsBox || !headingBox || !formBox) throw new Error('expected layout boxes');
  expect(accountsBox.y).toBeGreaterThanOrEqual(headingBox.y + headingBox.height - 1);
  expect(accountsBox.y + accountsBox.height).toBeLessThanOrEqual(formBox.y + 1);

  // The four accounts are visible without scrolling and each row is a thumb-sized target.
  const picks = accounts.locator('.at-demo-accounts__pick');
  await expect(picks).toHaveCount(4);
  for (const email of ['comprador@al-tiro.mx', 'demo@al-tiro.mx', 'revisor@al-tiro.mx', 'admin@al-tiro.mx']) {
    await expect(
      accounts.getByRole('button', { name: new RegExp(`: ${email.replaceAll('.', '\\.')}\\.`) }),
    ).toBeInViewport();
  }
  for (const pick of await picks.all()) {
    expect((await pick.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expectNoHorizontalOverflow(page);

  // Nothing floats over what the visitor has to fill: the card ends before the form starts.
  const email = page.getByLabel('Correo electrónico');
  const password = page.getByLabel('Contraseña', { exact: true });
  const submit = page.getByRole('button', { name: 'Entrar' });
  expect(await overlaps(accounts, email)).toBe(false);
  expect(await overlaps(accounts, password)).toBe(false);
  expect(await overlaps(accounts, submit)).toBe(false);

  // One tap fills both fields, folds the card out of the way and leaves focus on "Entrar".
  await accounts.getByRole('button', { name: PICK_BUYER }).click();
  await expect(email).toHaveValue(BUYER_EMAIL);
  await expect(password).toHaveValue(PASSWORD);
  await expect(card).toBeHidden();
  await expect(submit).toBeFocused();
  await expect(accounts.getByRole('status')).toHaveText(
    'Listo, llenamos la cuenta del Comprador. Toca Entrar.',
  );

  // The folded control fits in the flow, names what it opens and opens the card again.
  await expect(chip).toBeVisible();
  await expect(chip).toContainText('Cuentas de prueba');
  expect(await position(accounts)).toBe('static');
  expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await chip.click();
  await expect(card).toBeVisible();

  // Filled credentials still sign in with one more tap, even with the card open.
  await submit.click();
  await expect(page).not.toHaveURL(/\/entrar/);
  await expect(page).toHaveURL(/\/tiendas$/);
});

test('a demo account picked from the sign-up form moves it to sign in first', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Todavía no tengo cuenta' }).click();
  await expect(page.getByLabel('Nombre')).toBeVisible();

  const accounts = page.locator('at-demo-accounts');
  // The same card, still open by default after the mode switch.
  await expect(accounts.locator('.at-demo-accounts__card')).toBeVisible();
  await accounts.getByRole('button', { name: /^Vendedor: demo@al-tiro\.mx/ }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await expect(page.getByLabel('Nombre')).toHaveCount(0);
  await expect(page.getByLabel('Correo electrónico')).toHaveValue('demo@al-tiro.mx');
  await expect(page.getByLabel('Contraseña', { exact: true })).toHaveValue(PASSWORD);
});

test('the landing CTA opens the accounts even after the visitor collapsed them (#399)', async ({ page }) => {
  // Fold the card once: the choice is remembered for the browsing session (#383).
  await page.goto('/entrar');
  const card = page.locator('at-demo-accounts .at-demo-accounts__card');
  await expect(card).toBeVisible();
  await page.getByRole('button', { name: 'Ocultar las cuentas' }).click();
  await expect(card).toBeHidden();
  await expect(page.locator('at-demo-accounts .at-demo-accounts__chip')).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => sessionStorage.getItem(key), ACCOUNTS_PREFERENCE_KEY))
    .toBe('true');

  // The hero's "Probar la demo" must override it: it promised the accounts on screen.
  await page.goto('/');
  await page.locator('.landing__hero-copy').getByRole('link', { name: 'Probar la demo' }).click();
  await expect(page).toHaveURL(/\/entrar\?cuentas=abiertas$/);
  await expect(card).toBeVisible();
  await expect(page.getByRole('button', { name: PICK_BUYER })).toBeVisible();
});
