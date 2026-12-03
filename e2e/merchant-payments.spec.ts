import { expect, test } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';

test('a merchant connects pey and follows the pending CoDi activation', async ({ page }) => {
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `alta-pey-${suffix}@ejemplo.mx`);
  await createStore(page, `Abarrotes Pey ${suffix}`);

  await page.getByRole('link', { name: 'Conectar mis cobros con pey' }).click();
  await expect(page).toHaveURL(/\/alta\/pagos\/[\w-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Conecta tu cuenta de pey' })).toBeVisible();

  // The exact URL that goes into pey's portal, plus the 5-business-day explanation.
  await expect(page.locator('.merchant-payments__url')).toContainText('/v1/webhooks/payments');
  await expect(page.getByRole('button', { name: 'Copiar la URL' })).toBeVisible();
  await expect(page.getByText('La activación de CoDi tarda hasta 5 días hábiles')).toBeVisible();

  await page.getByLabel('Llave de API de pey').fill('pk_test_e2e_123456');
  await page.getByLabel('Secreto del webhook').fill('whsec_e2e_123456');
  await page.getByRole('button', { name: 'Guardar y revisar' }).click();

  // The E2E API runs with the fake verifier, which answers PENDING: the store stays simulated.
  await expect(page.getByRole('heading', { level: 2, name: 'Pey está revisando tu cuenta' })).toBeFocused();
  await expect(page.locator('.at-badge')).toHaveText('En espera de pey');
  await expect(page.getByText('Guardamos tus llaves de forma segura. Ya no las mostramos.')).toBeVisible();

  // The credentials are not shown again, and the merchant can still open their store.
  await expect(page.getByLabel('Llave de API de pey')).toHaveCount(0);
  await expect(page.getByLabel('Secreto del webhook')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Abrir la entrada de mi tienda' })).toBeVisible();

  // Reviewing again asks pey; with the fake verifier the account is still waiting.
  await page.getByRole('button', { name: 'Revisar de nuevo' }).click();
  await expect(page.getByText('Revisamos tu cuenta con pey.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Pey está revisando tu cuenta' })).toBeVisible();

  // Rotation (issue #109): charges switch to the new key now, and the retired webhook secret
  // keeps verifying in-flight payments for 24 h. The screen explains both before submitting.
  await page.getByRole('button', { name: 'Cambiar mis llaves' }).click();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Cambia tus llaves sin perder cobros' }),
  ).toBeFocused();
  await expect(
    page.getByText('Los cobros usan tu llave nueva desde el momento en que la guardamos.'),
  ).toBeVisible();
  await expect(
    page.getByText(
      'El secreto anterior del webhook sigue aceptando entregas de pagos en curso durante 24 horas. Después se borra solo.',
    ),
  ).toBeVisible();

  await page.getByLabel('Llave de API de pey').fill('pk_test_e2e_rotated_1');
  await page.getByLabel('Secreto del webhook').fill('whsec_e2e_rotated_1');
  await page.getByRole('button', { name: 'Cambiar mis llaves' }).click();

  // The one-shot note carries the exact instant the retired secret stops working, in es-MX.
  const rotated = page.locator('.merchant-payments__rotated');
  await expect(rotated).toBeVisible();
  await expect(rotated).toContainText('El secreto anterior sigue aceptando pagos en curso hasta el');
  // A real es-MX date, not a placeholder (`dd de <mes> de aaaa`); the exact format is unit-tested.
  await expect(rotated).toHaveText(/hasta el \d{1,2} de \p{L}+ de \d{4}/u);
  // The new secrets are never rendered back, and the store stays connected on the same screen.
  await expect(page.getByLabel('Llave de API de pey')).toHaveCount(0);
  await expect(page.getByLabel('Secreto del webhook')).toHaveCount(0);
  await expect(page.locator('.at-badge')).toHaveText('En espera de pey');
});

test('step 2 asks the merchant to sign in again when there is no session', async ({ page }) => {
  await page.goto('/alta/pagos/store-1');

  await expect(page).toHaveURL(/\/alta\/acceso\?motivo=sesion$/);
  await expect(page.getByText('Tu sesión terminó. Entra de nuevo para seguir con tu tienda.')).toBeVisible();
});
