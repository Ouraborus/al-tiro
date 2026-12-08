import { expect, test } from '@playwright/test';
import { CAMERA_BARCODE } from './support/fake-camera';
import { enterStore } from './support/roles';

test('the camera reads a real barcode and adds the product once', async ({ page }) => {
  await enterStore(page, 'demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await expect(page.locator('.scanner__stage')).toHaveAttribute('data-camera', 'live');

  // The fake camera films barcode CAMERA_BARCODE continuously: it must be added exactly once.
  await expect(page.locator('.scanner__card')).toContainText('Leche deslactosada alpura 1 L', {
    timeout: 15_000,
  });
  await page.waitForTimeout(1_000);
  await expect(page.getByRole('navigation', { name: 'Ver carrito' })).toContainText('1 producto');
  expect(CAMERA_BARCODE).toBe('7501055901425');
});
