import { expect, test, type Page } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';
import { enterStore, signOut } from './support/roles';

/**
 * #397: the two checkout modes of a live store. This project runs its own API with
 * `LIVE_PAYMENT_STORES=*` and the simulated account verifier (`ADAPTERS=fake`), so a store
 * registered here goes live on its key alone (#395) but its real pey factory is absent: the real
 * CoDi branch cannot complete under fake adapters, which is why the real-vs-simulated money path
 * is covered by the HTTP integration tests. This journey covers what a judge sees: the choice,
 * the simulated journey answered by the demo bank, and the marked receipt.
 */

const ALPURA = '7501055901425'; // copied from the demo catalog, $28.50

/** Creates a live store through `/alta` and connects a fake pey key (fake verifier). */
async function aLiveStore(page: Page): Promise<string> {
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `vivo-${suffix}@ejemplo.mx`);
  const code = await createStore(page, `Abarrotes Vivo ${suffix}`);
  await page.getByRole('link', { name: 'Conectar mis cobros con pey' }).click();
  await expect(page).toHaveURL(/\/alta\/pagos\/[\w-]+$/);
  // With LIVE_PAYMENT_STORES=* the screen takes the real form (not the hackathon demo one):
  // only the key and the webhook secret, and a key-only connect goes live (#395).
  await page.getByLabel('Llave de API de pey').fill('pk_test_e2e_vivo_1');
  await page.getByLabel('Secreto del webhook').fill('whsec_e2e_vivo_1');
  // The fake account checker scripts ACTIVE for any CoDi account (FAKE_ACCOUNT_CODI_STATUS),
  // so a key-only connect with a CoDi account id reaches the real live state (#395, #397).
  await page.getByLabel('Cuenta CoDi (opcional)').fill('01JBANKE2E00000000000001');
  await page.getByRole('button', { name: 'Guardar y revisar' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Ya cobras con CoDi' })).toBeVisible({
    timeout: 10_000,
  });
  return code;
}

/** Entry QR -> scan one product -> cart -> pay screen of a store. */
async function reachCheckout(page: Page, code: string): Promise<void> {
  await enterStore(page, code);
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(ALPURA);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await page.getByRole('button', { name: 'Pagar', exact: false }).click();
  await expect(page).toHaveURL(/\/pagar$/);
}

test('a live store offers real CoDi and a simulated payment; the simulated one ends marked', async ({
  page,
}) => {
  const code = await aLiveStore(page);
  // The shopper journey starts from a fresh role: the seller's session would land on /alta.
  await signOut(page);
  await reachCheckout(page, code);

  // Two clearly labelled modes, real CoDi selected by default (#397).
  await expect(page.getByRole('group', { name: '¿Cómo quieres pagar?' })).toBeVisible();
  const codi = page.getByRole('radio', { name: 'Pagar con CoDi' });
  const simulated = page.getByRole('radio', { name: 'Simular el pago' });
  await expect(codi).toBeChecked();
  await expect(simulated).not.toBeChecked();
  await expect(
    page.getByText('No se mueve dinero. Tu comprobante dirá que el pago fue simulado.'),
  ).toBeVisible();

  // Choosing the simulation explains it and the pay button names the selected mode.
  await simulated.check();
  await expect(page.locator('.checkout__mode-status')).toContainText('No se te cobra nada');
  await page.getByRole('button', { name: /Simular el pago de/ }).click();

  // Waiting state: the simulated mark is early and the demo bank answers.
  await expect(page.getByText('Pago simulado · no se cobra nada')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' })).toBeFocused();
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '¡Listo, pagado!' })).toBeVisible();
  await expect(page).toHaveURL(/\/comprobante$/, { timeout: 5_000 });

  // The receipt and exit pass are valid but marked: nothing was charged.
  await expect(page.getByText('Pago simulado')).toBeVisible();
  await expect(
    page.getByText('No se cobró nada. Tu comprobante es válido para salir de la tienda.'),
  ).toBeVisible();
  await expect(page.locator('.exit-pass__qr')).toBeVisible();
});

test('the fictional demo store keeps today’s flow: no choice, simulated automatically', async ({ page }) => {
  await reachCheckout(page, 'demo');
  await expect(page.getByRole('group', { name: '¿Cómo quieres pagar?' })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Simular el pago' })).toHaveCount(0);
  // Paying with the phone creates a simulated checkout and the demo bank still answers it.
  await page.getByLabel('Tu número celular').fill('5512345678');
  await page.getByRole('button', { name: /Pagar .* con CoDi/ }).click();
  await expect(page.getByText('Pago simulado · no se cobra nada')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprobar pago' })).toBeVisible();
});
