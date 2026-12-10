import { expect, test, type Page } from '@playwright/test';
import { enterStore } from './support/roles';

/**
 * The demo discount (#330, ADR-0024) at the reference viewport: the public demo charges MXN 0.01
 * for any basket, the shopper sees the store's real prices and why the charge is smaller, and the
 * receipt and the staff screen show the same breakdown.
 *
 * The API of the `mobile-360` webServer runs in its default debug environment, so the discount is
 * on; production goes through the same screens with no summary.
 */
const ALPURA = '7501055901425'; // $28.50
const SANTA_CLARA = '7501295600157'; // $31.00
const PHONE = '5512345678';

async function scanByTyping(page: Page, code: string) {
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('dialog', { name: 'Escribe el código' })).toBeHidden();
}

/** The three-row breakdown, wherever it is rendered. */
const summary = (page: Page, scope = '') => page.locator(`${scope} .at-price-summary`);

test('the demo discount shows the real prices and charges MXN 0.01 from cart to receipt', async ({
  page,
}) => {
  await enterStore(page, 'demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await expect(page).toHaveURL(/\/escanear$/);
  await scanByTyping(page, ALPURA);
  await scanByTyping(page, SANTA_CLARA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();

  // The cart keeps the real line prices and explains the discount before the shopper pays.
  const cartSummary = summary(page, '.cart__summary');
  await expect(cartSummary).toBeVisible();
  await expect(cartSummary.locator('dt')).toHaveText([
    'Subtotal',
    'Descuento de demostración',
    'Total a pagar',
  ]);
  await expect(cartSummary).toContainText('$59.50');
  // A real minus sign (U+2212), never a hyphen or the word "gratis".
  await expect(cartSummary).toContainText('−$59.49');
  await expect(cartSummary).toContainText('$0.01');
  await expect(page.locator('.cart__total at-price')).toHaveAttribute('centavos', '1');
  await page.getByRole('button', { name: 'Pagar $0.01' }).click();
  await expect(page).toHaveURL(/\/pagar$/);

  // /pagar reviews the same basket: the charge offered is the payable amount.
  const review = summary(page, '.at-ticket');
  await expect(review.locator('dt')).toHaveText(['Subtotal', 'Descuento de demostración', 'Total a pagar']);
  await expect(review).toContainText('$59.50');
  await expect(review).toContainText('−$59.49');
  await page.getByLabel('Tu número celular').fill(PHONE);
  await page.getByRole('button', { name: 'Pagar $0.01 con CoDi' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' })).toBeFocused();
  // The bank is asked for the discounted amount, not the shelf total.
  await expect(page.getByText('Es de Súper Al Tiro Demo por $0.01.')).toBeVisible();
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page).toHaveURL(/\/comprobante$/, { timeout: 5_000 });

  // The receipt shows what was paid and why it is not the shelf total.
  const receiptSummary = summary(page, '.exit-pass__summary');
  await expect(receiptSummary.locator('dt')).toHaveText(['Subtotal', 'Descuento de demostración', 'Pagado']);
  await expect(receiptSummary).toContainText('$59.50');
  await expect(receiptSummary).toContainText('−$59.49');
  await expect(receiptSummary).toContainText('$0.01');
  await expect(
    page.getByRole('img', { name: 'Código QR de tu comprobante de compra por $0.01' }),
  ).toBeVisible();
});

test('the discount follows an edit: the payable amount stays MXN 0.01 and the subtotal moves', async ({
  page,
}) => {
  await enterStore(page, 'demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await scanByTyping(page, ALPURA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  const cartSummary = summary(page, '.cart__summary');
  await expect(cartSummary.locator('dt')).toHaveText([
    'Subtotal',
    'Descuento de demostración',
    'Total a pagar',
  ]);
  await expect(cartSummary).toContainText('−$28.49');

  await page
    .getByRole('group', { name: 'Cantidad de Leche deslactosada alpura 1 L' })
    .getByRole('button', { name: 'Agregar uno' })
    .click();

  await expect(cartSummary).toContainText('$57.00');
  await expect(cartSummary).toContainText('−$56.99');
  await expect(page.locator('.cart__total at-price')).toHaveAttribute('centavos', '1');
});
