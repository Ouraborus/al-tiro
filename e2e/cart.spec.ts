import { expect, test, type Page } from '@playwright/test';
import { enterStore } from './support/roles';

const ALPURA = { code: '7501055901425', name: 'Leche deslactosada alpura 1 L' }; // $28.50
const SANTA_CLARA = { code: '7501295600157', name: 'Leche deslactosada Semidescremada Santa Clara 1 L' }; // $31.00

async function scanByTyping(page: Page, code: string) {
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('dialog', { name: 'Escribe el código' })).toBeHidden();
}

/** Door QR → scanner → two products → cart. */
async function reachCart(page: Page) {
  await enterStore(page, 'demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await scanByTyping(page, ALPURA.code);
  await scanByTyping(page, SANTA_CLARA.code);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
}

const total = (page: Page) => page.locator('.cart__total at-price');

test('the cart lists what was scanned, edits update the total, and paying is one tap', async ({ page }) => {
  await reachCart(page);
  await expect(page.getByText('2 productos')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(2);
  await expect(total(page)).toHaveAttribute('centavos', '5950');
  await expect(page.getByRole('button', { name: 'Pagar $59.50' })).toBeInViewport();

  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.ok());
  await page
    .getByRole('group', { name: `Cantidad de ${ALPURA.name}` })
    .getByRole('button', { name: 'Agregar uno' })
    .click();
  // The total changes at once; the server is told once the shopper pauses.
  await expect(total(page)).toHaveAttribute('centavos', '8800');
  await saved;
  await expect(page.getByText('3 productos')).toBeVisible();

  await page.getByRole('button', { name: `Quitar ${SANTA_CLARA.name}` }).click();
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(total(page)).toHaveAttribute('centavos', '5700');
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(2);

  // The edit was saved: it survives a reload.
  await page.reload();
  await expect(total(page)).toHaveAttribute('centavos', '8800');

  await page.getByRole('button', { name: 'Pagar $88.00' }).click();
  await expect(page).toHaveURL(/\/pagar$/);
});

test('without signal the cart stays readable and paying explains it needs a connection', async ({
  page,
  context,
}) => {
  await reachCart(page);
  await context.setOffline(true);
  await expect(page.getByText('Sin conexión. Este es tu carrito guardado en el teléfono.')).toBeVisible();
  const pay = page.getByRole('button', { name: 'Pagar $59.50' });
  await expect(pay).toHaveAttribute('aria-disabled', 'true');
  await expect(pay).toHaveAccessibleDescription(
    'Para pagar necesitas conexión. Tu carrito está guardado en el teléfono.',
  );

  await context.setOffline(false);
  await expect(pay).not.toHaveAttribute('aria-disabled');
});
