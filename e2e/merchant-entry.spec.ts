import { expect, test } from '@playwright/test';
import { createStore, uniqueSuffix } from './support/merchant';
import { signInBuyer, signInSeller } from './support/roles';

/**
 * The seller's read-only entry preview (ADR-0023). `/s/:code` belongs to the buyer role, so the
 * seller opens their own QR from `/alta` instead of being bounced by the guard.
 */
test('a seller previews the entry of each of their stores', async ({ page }) => {
  await signInSeller(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('.onboarding__store').first()).toBeVisible();

  // The demonstration store belongs to the demo seller; its entry opens read-only.
  await page.getByRole('link', { name: 'Abrir la entrada' }).first().click();
  await expect(page).toHaveURL(/\/alta\/tienda\/store-demo\/entrada$/);
  await expect(page.getByRole('heading', { level: 1, name: 'La entrada de tu tienda' })).toBeVisible();
  await expect(page.getByRole('img', { name: /QR de entrada de / })).toBeVisible();
  await expect(page.locator('.merchant-entry__code').first()).toHaveText('demo');

  // A seller with more than one store previews the one whose card was tapped.
  await page.getByRole('link', { name: 'Volver a mis tiendas' }).click();
  await expect(page).toHaveURL(/\/alta$/);
  const name = `Abarrotes Entrada ${uniqueSuffix()}`;
  const code = await createStore(page, name);
  // The create flow leaves its "tu tienda está lista" card; the list is on `/alta`.
  await page.goto('/alta');
  const row = page.locator('.onboarding__store').filter({ hasText: name });
  await expect(row).toBeVisible();
  await row.getByRole('link', { name: 'Abrir la entrada' }).click();
  await expect(page).toHaveURL(/\/alta\/tienda\/[\w-]+\/entrada$/);
  await expect(page.getByRole('heading', { level: 1, name: 'La entrada de tu tienda' })).toBeVisible();
  await expect(page.locator('.merchant-entry__code').first()).toHaveText(code);
});

test('the preview does not fetch a store that is not in the account', async ({ page }) => {
  await signInSeller(page);
  await page.goto('/alta/tienda/store-someone-else/entrada');

  await expect(page.getByRole('heading', { level: 2, name: 'No encontramos esa tienda' })).toBeVisible();
  await page.getByRole('link', { name: 'Volver a mis tiendas' }).click();
  await expect(page).toHaveURL(/\/alta$/);
});

test('a buyer cannot open the seller entry preview', async ({ page }) => {
  await signInBuyer(page);
  await page.goto('/alta/tienda/store-demo/entrada');

  // The router sends the buyer to their own home before the seller screen can mount (ADR-0020).
  await expect(page).toHaveURL(/\/tiendas$/);
});
