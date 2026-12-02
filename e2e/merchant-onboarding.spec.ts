import { expect, test } from '@playwright/test';

test('a merchant registers a store and gets an entry QR that works immediately', async ({ page }) => {
  await page.goto('/alta');
  await expect(page.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();

  await page.getByLabel('Nombre de la tienda').fill('Abarrotes La Esquina');
  await page.getByLabel('Sucursal (opcional)').fill('Centro');
  await page.getByRole('button', { name: 'Crear mi tienda' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Tu tienda está lista' })).toBeFocused();
  await expect(page.getByText('abarrotes-la-esquina')).toBeVisible();
  // The QR is drawn as an SVG with an accessible name, not as an image file.
  await expect(page.locator('.onboarding__qr')).toHaveAttribute('role', 'img');
  await expect(page.getByText(/modo demostración/)).toBeVisible();

  await page.getByRole('link', { name: 'Abrir la entrada' }).click();

  await expect(page).toHaveURL(/\/s\/abarrotes-la-esquina$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Compra sin hacer fila' })).toBeVisible();
  await expect(page.getByText('Abarrotes La Esquina')).toBeVisible();
});

test('the store entry screen offers the merchant path', async ({ page }) => {
  await page.goto('/s/demo');

  await page.getByRole('link', { name: '¿Tienes una tienda? Da de alta Al Tiro' }).click();

  await expect(page).toHaveURL(/\/alta$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();
});
