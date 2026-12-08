import { expect, test } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';

// HACKATHON(#31): remove after Hackatón México 2026 (restore the real pending-activation journey).
// The production default lets only the team's store use its own pey account, and the E2E API runs
// it: a merchant store connects in hackathon demo mode. The real connection is covered by the API
// integration tests with an explicit LIVE_PAYMENT_STORES.
test('a merchant tries the pey connection in hackathon demo mode, told so before pasting anything', async ({
  page,
}) => {
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `alta-pey-${suffix}@ejemplo.mx`);
  await createStore(page, `Abarrotes Pey ${suffix}`);

  await page.getByRole('link', { name: 'Conectar mis cobros con pey' }).click();
  await expect(page).toHaveURL(/\/alta\/pagos\/[\w-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Conecta tu cuenta de pey' })).toBeVisible();

  // The exact URL that goes into pey's portal, and the demo explained before any key is typed.
  await expect(page.locator('.merchant-payments__url')).toContainText('/v1/webhooks/payments');
  await expect(page.getByRole('button', { name: 'Copiar la URL' })).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Demostración del Hackatón México 2026' }),
  ).toBeVisible();
  await expect(page.getByText(/Tus llaves no se envían a pey ni se guardan/)).toBeVisible();
  await expect(page.getByText('CoDi tarda hasta 5 días hábiles')).toHaveCount(0);
  // The floating notice says the same on every merchant screen of this store.
  await expect(page.locator('at-demo-notice')).toContainText('Estás en modo demostración');

  await page.getByLabel('Llave de API de pey').fill('pk_test_e2e_123456');
  await page.getByLabel('Secreto del webhook').fill('whsec_e2e_123456');
  await page.getByRole('button', { name: 'Probar la conexión' }).click();

  await expect(page.getByRole('heading', { level: 2, name: 'Tus cobros ya están listos' })).toBeFocused();
  await expect(page.locator('.merchant-payments__status .at-badge')).toHaveText('Modo demostración');
  await expect(
    page.getByText('Listo. No guardamos tus llaves. En esta demostración no las necesitamos.'),
  ).toBeVisible();

  // The keys are not shown again, and the merchant can still open their store.
  await expect(page.getByLabel('Llave de API de pey')).toHaveCount(0);
  await expect(page.getByLabel('Secreto del webhook')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Abrir la entrada de mi tienda' })).toBeVisible();

  await page.getByRole('button', { name: 'Revisar de nuevo' }).click();
  await expect(page.getByText('Revisamos tu cuenta de demostración.')).toBeVisible();

  // Rotation in demo mode: nothing is stored, so there is no 24 h overlap to explain.
  await page.getByRole('button', { name: 'Cambiar mis llaves' }).click();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Cambia tus llaves sin perder cobros' }),
  ).toBeFocused();
  await expect(page.locator('.merchant-payments__rotate')).toContainText('Tus llaves no se envían a pey');
  await page.getByLabel('Llave de API de pey').fill('pk_test_e2e_rotated_1');
  await page.getByLabel('Secreto del webhook').fill('whsec_e2e_rotated_1');
  await page.getByRole('button', { name: 'Cambiar mis llaves' }).click();
  await expect(page.locator('.merchant-payments__rotated')).toHaveText(
    'Listo. Cambiamos tus llaves en la demostración. No las guardamos.',
  );
  await expect(page.getByLabel('Llave de API de pey')).toHaveCount(0);
  await expect(page.locator('.merchant-payments__status .at-badge')).toHaveText('Modo demostración');
});

test('step 2 asks the merchant to sign in when there is no session', async ({ page }) => {
  await page.goto('/alta/pagos/store-1');

  // The router guard sends the visitor to the one login with the way back (ADR-0020).
  await expect(page).toHaveURL(/\/entrar\?motivo=sesion&volver=%2Falta%2Fpagos%2Fstore-1$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await expect(page.getByText('Tu sesión terminó. Entra de nuevo para seguir donde ibas.')).toBeVisible();
});
