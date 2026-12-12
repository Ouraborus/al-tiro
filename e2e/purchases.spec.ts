import { expect, test, type Page } from '@playwright/test';
import { enterStore } from './support/roles';

// The demo notice now sits in the band and does not animate; the screenshots still skip motion.
test.use({ reducedMotion: 'reduce' });

// The shelf price of the one product, in centavos: the demo discount (#330) charges MXN 0.01 on
// top of it, so the cart buttons, the history total and the receipt show the charged amount while
// the paid line keeps the real price.
const ALPURA = { code: '7501055901425', name: 'Leche deslactosada alpura 1 L', centavos: 2_850 };
const PHONE = '5512345678';

/** Door QR → scan one product → cart → pay screen → CoDi request → demo bank approves. */
async function buyInDemo(page: Page): Promise<void> {
  // The store QR opens scan mode directly (#341).
  await enterStore(page, 'demo');
  await expect(page).toHaveURL(/\/escanear$/);
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(ALPURA.code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  // The demo charges MXN 0.01 for the basket: the real shelf price stays on the line (#330).
  const cartSummary = page.locator('.cart__summary .at-price-summary');
  await expect(cartSummary).toContainText('Descuento de demostración');
  await expect(cartSummary).toContainText('$28.50');
  await expect(cartSummary).toContainText('−$28.49');
  await expect(cartSummary).toContainText('$0.01');
  await page.getByRole('button', { name: 'Pagar $0.01' }).click();
  await page.getByLabel('Tu número celular').fill(PHONE);
  await page.getByRole('button', { name: 'Pagar $0.01 con CoDi' }).click();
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
  // The destination tap closes the sheet, so it never covers the screen it opened.
  await expect(page.getByRole('dialog', { name: 'Menú' })).toBeHidden();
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
  // The history total is what was charged, not the shelf prices: the demo discount charged $0.01.
  await expect(row).toContainText('$0.01');
  // The receipt was just issued and this phone can open it: the purchase is valid.
  await expect(row.locator('.at-badge')).toHaveText('Vigente');

  // Screenshot artifact for the PR (reference viewport): fold the demo notice into its labelled
  // strip (it is part of the masthead, never an overlay) so the screenshot shows the list clearly.
  await page.getByRole('button', { name: 'Ocultar el aviso' }).click();
  await page.screenshot({ path: 'docs/screenshots/purchases.png', fullPage: true });

  await row.click();
  await expect(page).toHaveURL(/\/compras\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Tu compra' })).toBeVisible();
  // The paid line keeps the real shelf price, while the purchase total is the charged amount.
  await expect(page.locator('.purchase-detail__lines')).toContainText(ALPURA.name);
  await expect(page.locator('.purchase-detail__lines at-price')).toHaveAttribute(
    'centavos',
    String(ALPURA.centavos),
  );
  await expect(page.locator('.purchase-detail__total at-price')).toHaveAttribute('centavos', '1');
  // The device's current visit: the receipt is one tap away.
  await expect(page.getByRole('link', { name: 'Ver comprobante' })).toHaveAttribute('href', '/comprobante');
  await page.screenshot({ path: 'docs/screenshots/purchase-detail.png', fullPage: true });
});
