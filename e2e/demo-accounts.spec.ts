import { expect, test, type Locator } from '@playwright/test';
import { expectAboveTheFold, expectNoHorizontalOverflow } from './support/layout';

/**
 * The four published demo accounts on the one login (#383, #399), at the reference phone size.
 * They are in the page flow right after the heading, open by default and compact: a 2×2 grid of
 * role buttons whose accessible names carry the email. A tap fills the sign-in form (#393); the
 * fold control lives in the card header, so it stays reachable when 200 % text caps the card.
 * The published accounts exist because the test API runs with `SEED_DEMO_SALES=true`.
 */

const BUYER_EMAIL = 'comprador@al-tiro.mx';
const PASSWORD = 'al-tiro-demo';
const PICK_BUYER = `Comprador: ${BUYER_EMAIL}. Llenar el acceso con esta cuenta`;
const ACCOUNTS_PREFERENCE_KEY = 'al-tiro-staff:demo-accounts-collapsed';
const FOLD = 'Ocultar las cuentas de prueba';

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

test('the phone shows the four accounts compact and open, and one tap fills the login', async ({ page }) => {
  await page.goto('/entrar');
  const heading = page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' });
  await expect(heading).toBeVisible();

  const accounts = page.locator('at-demo-accounts');
  const card = accounts.locator('.at-demo-accounts__card');
  const chip = accounts.locator('.at-demo-accounts__chip');
  const fold = accounts.getByRole('button', { name: FOLD });

  // Open by default and in the page flow: no tap and no floating chip to find first (#399).
  await expect(card).toBeVisible();
  await expect(chip).toBeHidden();
  await expect(card).toContainText('Prueba la demo');
  await expect(accounts.locator('.at-demo-accounts__password')).toBeHidden();
  expect(await position(accounts)).toBe('static');

  // Compact 2×2 grid: the role is visible, the email stays in each button's accessible name.
  const picks = accounts.locator('.at-demo-accounts__pick');
  await expect(picks).toHaveCount(4);
  for (const email of ['comprador@al-tiro.mx', 'demo@al-tiro.mx', 'revisor@al-tiro.mx', 'admin@al-tiro.mx']) {
    await expect(
      accounts.getByRole('button', { name: new RegExp(`: ${email.replaceAll('.', '\\.')}\\.`) }),
    ).toBeVisible();
  }
  await expect(accounts.locator('.at-demo-accounts__email').first()).toBeHidden();
  const [firstBox, secondBox, thirdBox] = await Promise.all([
    picks.nth(0).boundingBox(),
    picks.nth(1).boundingBox(),
    picks.nth(2).boundingBox(),
  ]);
  if (!firstBox || !secondBox || !thirdBox) throw new Error('expected layout boxes for the accounts');
  expect(secondBox.y, 'two columns share a row').toBe(firstBox.y);
  expect(thirdBox.y, 'the second row starts below the first').toBeGreaterThan(firstBox.y);
  // Sub-pixel layout on the emulated phone reports 43.99 for a 44 px target: round first.
  expect(Math.round(firstBox.height)).toBeGreaterThanOrEqual(44);

  // Reading order: the card is after the heading and before the form.
  const accountsBox = await accounts.boundingBox();
  const headingBox = await heading.boundingBox();
  const formBox = await page.locator('.merchant-auth__form').boundingBox();
  if (!accountsBox || !headingBox || !formBox) throw new Error('expected layout boxes');
  expect(accountsBox.y).toBeGreaterThanOrEqual(headingBox.y + headingBox.height - 1);
  expect(accountsBox.y + accountsBox.height).toBeLessThanOrEqual(formBox.y + 1);

  // With the accounts open the form is reachable on the first screen: the email field and the
  // submit are above the fold, and the fold control (top of the card) is visible without scrolling.
  const email = page.getByLabel('Correo electrónico');
  const password = page.getByLabel('Contraseña', { exact: true });
  const submit = page.getByRole('button', { name: 'Entrar' });
  await expect(fold).toBeInViewport();
  expect(Math.round((await fold.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
  await expectAboveTheFold(page, email);
  await expectAboveTheFold(page, submit);
  await expectNoHorizontalOverflow(page);
  expect(await overlaps(accounts, email)).toBe(false);
  expect(await overlaps(accounts, password)).toBe(false);
  expect(await overlaps(accounts, submit)).toBe(false);

  // Evidence for the docs (the landing spec's convention): this file is refreshed by the e2e run.
  await page.screenshot({ path: 'docs/screenshots/access.png', fullPage: true, scale: 'css' });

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
  expect(Math.round((await chip.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
  await chip.click();
  await expect(card).toBeVisible();
  await expect(fold).toBeVisible();

  // Filled credentials still sign in with one more tap.
  await submit.click();
  await expect(page).not.toHaveURL(/\/entrar/);
  await expect(page).toHaveURL(/\/tiendas$/);
});

test('the demo accounts keep the fold control reachable at 200 % text (#399)', async ({ page }) => {
  await page.goto('/entrar');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });

  const accounts = page.locator('at-demo-accounts');
  const card = accounts.locator('.at-demo-accounts__card');
  const fold = accounts.getByRole('button', { name: FOLD });
  await expect(card).toBeVisible();

  // The card is height-capped and scrolls inside, so its header keeps the way out on screen.
  expect(await card.evaluate((node) => getComputedStyle(node).overflowY)).toBe('auto');
  const size = page.viewportSize();
  if (!size) throw new Error('the project sets no viewport');
  const cardBox = await card.boundingBox();
  if (!cardBox) throw new Error('expected the card box');
  expect(cardBox.height, 'the phone card never grows past 58dvh').toBeLessThanOrEqual(size.height * 0.58 + 1);

  await expectNoHorizontalOverflow(page);

  // The band alone is taller than the phone viewport at 200 % text, so the card is one scroll
  // away. The fold control sits in the card header, so it is reachable at once instead of three
  // viewports down a long list.
  await card.scrollIntoViewIfNeeded();
  const scrolledCard = await card.boundingBox();
  const foldBox = await fold.boundingBox();
  if (!scrolledCard || !foldBox) throw new Error('expected the capped card and its fold control');
  // It sits in the top half of the card, not at the end of the list (the old bug was ~3 viewports down).
  expect(foldBox.y - scrolledCard.y, 'the fold control lives in the card header').toBeLessThan(
    scrolledCard.height / 2,
  );
  await expect(fold).toBeInViewport();
  await fold.click();

  const chip = accounts.locator('.at-demo-accounts__chip');
  await expect(card).toBeHidden();
  await expect(chip).toBeVisible();
  await chip.scrollIntoViewIfNeeded();
  await expect(chip).toBeInViewport();
});

test('a demo account picked from the sign-up form moves it to sign in first', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Todavía no tengo cuenta' }).click();
  await expect(page.getByLabel('Nombre')).toBeVisible();

  const accounts = page.locator('at-demo-accounts');
  // The same card, still open by default after the mode switch.
  await expect(accounts.locator('.at-demo-accounts__card')).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/access-sign-up.png', fullPage: true, scale: 'css' });
  await accounts.getByRole('button', { name: /^Vendedor: demo@al-tiro\.mx/ }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await expect(page.getByLabel('Nombre')).toHaveCount(0);
  await expect(page.getByLabel('Correo electrónico')).toHaveValue('demo@al-tiro.mx');
  await expect(page.getByLabel('Contraseña', { exact: true })).toHaveValue(PASSWORD);
});

test('the /entrar?cuentas=abiertas flag opens the accounts after a stored collapse (#399)', async ({
  page,
}) => {
  // Fold the card once: the choice is remembered for the browsing session (#383).
  await page.goto('/entrar');
  const card = page.locator('at-demo-accounts .at-demo-accounts__card');
  const chip = page.locator('at-demo-accounts .at-demo-accounts__chip');
  await expect(card).toBeVisible();
  await page.getByRole('button', { name: FOLD }).click();
  await expect(card).toBeHidden();
  await expect(chip).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => sessionStorage.getItem(key), ACCOUNTS_PREFERENCE_KEY))
    .toBe('true');

  // The flag wins over the remembered collapse, so the address is shareable and reloadable.
  await page.goto('/entrar?cuentas=abiertas');
  await expect(card).toBeVisible();
  await expect(chip).toBeHidden();
  await expect(page.getByRole('button', { name: PICK_BUYER })).toBeVisible();

  // And the landing's "Probar la demo" hero action uses exactly that address.
  await page.getByRole('button', { name: FOLD }).click();
  await expect(card).toBeHidden();
  await page.goto('/');
  await page.locator('.landing__hero-copy').getByRole('link', { name: 'Probar la demo' }).click();
  await expect(page).toHaveURL(/\/entrar\?cuentas=abiertas$/);
  await expect(card).toBeVisible();
  await expect(page.getByRole('button', { name: PICK_BUYER })).toBeVisible();
});
