import { expect, test, type Page } from '@playwright/test';
import { enterStore } from './support/roles';

const ALPURA = { code: '7501055901425', name: 'Leche deslactosada alpura 1 L' }; // $28.50
const PHONE = '5512345678';

/** Door QR → scan one product → cart → pay screen → CoDi request → demo bank approves. */
async function buyInDemo(page: Page): Promise<void> {
  await enterStore(page, 'demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(ALPURA.code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await page.getByRole('button', { name: 'Pagar $28.50' }).click();
  await page.getByLabel('Tu número celular').fill(PHONE);
  await page.getByRole('button', { name: 'Pagar $28.50 con CoDi' }).click();
  // Demo mode (simulated provider): answer for the bank. The confirmation arrives over SSE.
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page).toHaveURL(/\/comprobante$/, { timeout: 5_000 });
}

/** Opens "Mis compras" from the app menu, the only way in from any shopper screen. */
async function openPurchases(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Abrir el menú' }).click();
  const menu = page.getByRole('dialog', { name: 'Menú' });
  await expect(menu).toBeVisible();
  await menu.getByRole('link', { name: 'Mis compras' }).click();
  await expect(page).toHaveURL(/\/compras$/);
}

test('a buyer buys in the demo store and finds the purchase, with its lines, in "Mis compras"', async ({
  page,
}) => {
  await buyInDemo(page);
  await openPurchases(page);

  await expect(page.getByRole('heading', { level: 1, name: 'Mis compras' })).toBeVisible();
  const row = page.locator('.purchases__purchase').first();
  await expect(row).toContainText('Súper Al Tiro Demo');
  await expect(row).toContainText('1 producto');
  await expect(row).toContainText('$28.50');
  // The receipt was just issued and this phone can open it: the purchase is valid.
  await expect(row.locator('.at-badge')).toHaveText('Vigente');

  await row.click();
  await expect(page).toHaveURL(/\/compras\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Tu compra' })).toBeVisible();
  await expect(page.locator('.purchase-detail__lines')).toContainText(ALPURA.name);
  await expect(page.locator('.purchase-detail__total at-price')).toHaveAttribute('centavos', '2850');
  // The device's current visit: the receipt is one tap away.
  await expect(page.getByRole('link', { name: 'Ver comprobante' })).toHaveAttribute('href', '/comprobante');
});
