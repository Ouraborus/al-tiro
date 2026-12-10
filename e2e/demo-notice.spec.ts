import { expect, test, type Locator } from '@playwright/test';
import { enterStore, signInBuyer } from './support/roles';

/** The two boxes share at least one pixel. */
const overlaps = async (a: Locator, b: Locator): Promise<boolean> => {
  const [x, y] = [await a.boundingBox(), await b.boundingBox()];
  if (!x || !y) return false;
  return x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height;
};

test('a simulated store shows the demo notice above the thumb zone, and a collapse lasts the session', async ({
  page,
}) => {
  // The store QR drops the signed-in buyer straight into the scanner (#341); the shell's notice
  // about the simulated store follows the visit there.
  await enterStore(page, 'demo');
  await expect(page).toHaveURL(/\/escanear$/);
  const notice = page.locator('at-demo-notice');
  const card = notice.locator('.at-demo-notice__card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Tienda de demostración');
  await expect(card).toContainText('no se te cobra nada');
  // The store entry no longer repeats it on its own: one notice, one place.
  await expect(page.locator('.store-entry__demo-note')).toHaveCount(0);

  // It never covers the primary action, and stays out of the bottom third of 360×780.
  const primary = page.getByRole('link', { name: 'Ver carrito' });
  await expect(primary).toBeInViewport();
  expect(await overlaps(card, primary)).toBe(false);
  const box = await card.boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThan((780 * 2) / 3);
  // The band's controls (the menu) stay reachable while it is open.
  expect(await overlaps(card, page.getByRole('button', { name: 'Abrir el menú' }))).toBe(false);

  await notice.getByRole('button', { name: 'Ocultar el aviso' }).click();
  const chip = notice.getByRole('button', { name: /^Demo/ });
  await expect(chip).toBeVisible();
  await expect(chip).toBeFocused();
  await expect(card).toBeHidden();
  const chipBox = await chip.boundingBox();
  expect(chipBox?.height ?? 0).toBeGreaterThanOrEqual(44);

  // The rest of the visit keeps the chip; the scanner and the cart are the same store.
  await expect(page).toHaveURL(/\/escanear$/);
  await expect(chip).toBeVisible();
  await page.reload();
  await expect(chip).toBeVisible();

  await chip.click();
  await expect(card).toBeVisible();
  await expect(notice.getByRole('button', { name: 'Ocultar el aviso' })).toBeFocused();
});

test('pages that are not a store, like the landing page, show no demo notice', async ({ page }) => {
  await signInBuyer(page);
  await expect(page.locator('at-demo-notice .at-demo-notice__card')).toBeHidden();
  await expect(page.locator('at-demo-notice .at-demo-notice__chip')).toBeHidden();
});
