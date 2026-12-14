import { expect, test, type Page } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';
import { enterStore, signOut } from './support/roles';

/**
 * Product rule (supersedes the #397 checkout choice): a live store always charges real CoDi
 * through its own pey account and never offers, or accepts, a simulated payment; only a store
 * whose payments are simulated (the fictional demo store) runs the demo bank.
 *
 * This project runs its own API with `LIVE_PAYMENT_STORES=*` and the simulated account verifier
 * (`ADAPTERS=fake`), so a store registered here reaches live mode on its key alone (#395). The
 * deployment has no real pey adapter, though: a live store's gateway cannot be built, so paying
 * must fail with the connection error instead of silently falling back to the demo bank. The real
 * charge path itself is covered by the HTTP integration tests against a FakePeyServer.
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

test('a live store shows the real CoDi form and never offers a simulated payment', async ({ page }) => {
  const code = await aLiveStore(page);
  // The shopper journey starts from a fresh role: the seller's session would land on /alta.
  await signOut(page);
  await reachCheckout(page, code);

  // The review screen is the real flow: the phone number and the amount, nothing to choose.
  await expect(page.getByRole('heading', { level: 1, name: 'Paga con CoDi' })).toBeVisible();
  await expect(page.getByLabel('Tu número celular')).toBeVisible();
  const pay = page.getByRole('button', { name: /Pagar .* con CoDi/ });
  await expect(pay).toBeVisible();
  await expect(page.getByRole('group', { name: '¿Cómo quieres pagar?' })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Simular el pago' })).toHaveCount(0);
  await expect(page.getByText('Simular el pago')).toHaveCount(0);
  // The demo bank only exists on a simulated checkout; a live store's review has no trace of it.
  await expect(page.getByRole('heading', { name: 'Banco simulado' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Aprobar pago' })).toHaveCount(0);

  // This deployment cannot build a live store's real gateway (ADAPTERS=fake), so the charge fails
  // closed: the store is told it cannot charge yet, and the money path never falls back to the
  // simulated provider. That is the invariant: a live store cannot reach a simulated checkout.
  await page.getByLabel('Tu número celular').fill('5512345678');
  await pay.click();
  await expect(page.getByText('Esta tienda no puede cobrar todavía')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprobar pago' })).toHaveCount(0);
});

test('the fictional demo store keeps its flow: no choice, simulated automatically', async ({ page }) => {
  await reachCheckout(page, 'demo');
  await expect(page.getByLabel('Tu número celular')).toBeVisible();
  await expect(page.getByRole('group', { name: '¿Cómo quieres pagar?' })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Simular el pago' })).toHaveCount(0);
  // Paying with the phone creates a simulated checkout and the demo bank still answers it.
  await page.getByLabel('Tu número celular').fill('5512345678');
  await page.getByRole('button', { name: /Pagar .* con CoDi/ }).click();
  await expect(page.getByText('Pago simulado · no se cobra nada')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprobar pago' })).toBeVisible();
});
