import { expect, test, type Page } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';

/**
 * Published demonstration credential (#108). It is public on purpose, like the staff PINs; the
 * source of truth is `apps/api/src/main/seed/demo-sales.ts` and docs/OPERATIONS.md.
 */
const DEMO_MERCHANT_EMAIL = 'demo@al-tiro.mx';
const DEMO_MERCHANT_PASSWORD = 'al-tiro-demo';

const signInDemoMerchant = async (page: Page): Promise<void> => {
  // `/alta` gates the store screens behind the one login (ADR-0020): the visitor is sent to
  // `/entrar`, and this seller account lands back on the onboarding screen.
  await page.goto('/alta');
  await expect(page).toHaveURL(/\/entrar\?motivo=sesion&volver=%2Falta$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await page.getByLabel('Correo electrónico').fill(DEMO_MERCHANT_EMAIL);
  await page.getByLabel('Contraseña', { exact: true }).fill(DEMO_MERCHANT_PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/alta$/);
};

test('the published demo merchant opens a labelled demonstration week', async ({ page }) => {
  await signInDemoMerchant(page);
  await page.goto('/panel');

  await expect(page.getByRole('heading', { level: 1, name: 'Cómo va tu tienda' })).toBeVisible();
  // The seeded fictional store, labelled in the banner and not showing zeros.
  await expect(page.getByRole('heading', { level: 2, name: 'Datos de demostración' })).toBeVisible();
  // The same text is also in the offscreen live region that announced it; check the visible one.
  await expect(page.locator('.merchant-metrics__demo-data-body')).toHaveText(
    'Estas ventas, comprobantes y revisiones son de ejemplo y no cuentan como actividad real.',
  );
  await expect(page.locator('.merchant-metrics__amount')).not.toHaveText('$0.00');
  await expect(page.locator('.merchant-metrics__store')).toHaveText('Súper Al Tiro Demo');

  // The banner is labelled for assistive tech by the visible heading, not only by colour.
  const banner = page.locator('.merchant-metrics__demo-data');
  const labelledBy = await banner.getAttribute('aria-labelledby');
  expect(labelledBy).toBeTruthy();
  await expect(page.locator(`#${labelledBy}`)).toHaveText('Datos de demostración');
});

test("a real merchant's panel never shows the demonstration banner", async ({ page }) => {
  const email = `panel-real-${uniqueSuffix()}@ejemplo.mx`;
  await signUpMerchant(page, email);
  await createStore(page, `Abarrotes Real ${uniqueSuffix()}`);

  await page.goto('/panel');
  await expect(page.getByRole('heading', { level: 1, name: 'Cómo va tu tienda' })).toBeVisible();
  await expect(page.locator('.merchant-metrics__demo-data')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2, name: 'Aún no hay ventas' })).toBeVisible();
});
