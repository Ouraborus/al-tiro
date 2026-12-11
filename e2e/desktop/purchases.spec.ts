import { expect, test, type Page } from '@playwright/test';
import { enterStore } from '../support/roles';
import { box, expectNoHorizontalOverflow } from '../support/layout';

/**
 * Purchase history on an iPad and a laptop (#370): each purchase reads as one table line (store,
 * date and receipt status side by side, the total at the end) and the detail stays a
 * receipt-sized column instead of stretching across the window.
 */

test.use({ reducedMotion: 'reduce' });

/** Door QR, one product, pay with the simulated bank: leaves one purchase in the history. */
async function buyInDemo(page: Page): Promise<void> {
  await enterStore(page, 'demo');
  await expect(page).toHaveURL(/\/escanear$/);
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill('7501055901425');
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await page.getByRole('button', { name: 'Pagar $0.01' }).click();
  await page.getByLabel('Tu número celular').fill('5512345678');
  await page.getByRole('button', { name: 'Pagar $0.01 con CoDi' }).click();
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page).toHaveURL(/\/comprobante$/, { timeout: 5_000 });
}

test('a purchase is one table line and its detail a receipt-sized column', async ({ page }) => {
  await buyInDemo(page);
  await page.goto('/compras');
  await expect(page.getByRole('heading', { level: 1, name: 'Mis compras' })).toBeVisible();

  const row = page.locator('.purchases__purchase').first();
  await expect(row).toBeVisible();
  const title = await box(row.locator('.at-row__title'));
  const date = await box(row.locator('.purchases__date'));
  const status = await box(row.locator('.purchases__status'));
  expect(
    Math.abs(title.y + title.height / 2 - (date.y + date.height / 2)),
    'date on the title line',
  ).toBeLessThan(8);
  expect(
    Math.abs(title.y + title.height / 2 - (status.y + status.height / 2)),
    'status on the title line',
  ).toBeLessThan(8);
  expect(date.x).toBeGreaterThan(title.x);
  await expectNoHorizontalOverflow(page);

  await row.click();
  await expect(page).toHaveURL(/\/compras\/[\w-]+$/);
  const content = await box(page.locator('.purchase-detail__content'));
  expect(content.width).toBeLessThanOrEqual(32 * 16 + 1);
  await expectNoHorizontalOverflow(page);
});
