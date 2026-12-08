import { expect, test, type Page } from '@playwright/test';
import { enterStore, signInBuyer } from './support/roles';

const ALPURA = { code: '7501055901425', name: 'Leche deslactosada alpura 1 L', price: '$28.50' };
const UNKNOWN = '96385074'; // valid EAN-8, not sold in the demo store

/** Enters the demo store and reaches the scanner, as a shopper does from the door QR. */
async function enterScanner(page: Page) {
  await enterStore(page, 'demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await expect(page).toHaveURL(/\/escanear$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea tus productos' })).toBeFocused();
}

const dock = (page: Page) => page.getByRole('navigation', { name: 'Ver carrito' });

test('typing a code adds the product, with undo, and the dock keeps the total', async ({ page }) => {
  await enterScanner(page);
  await expect(page.locator('.scanner__stage')).toHaveAttribute('data-camera', 'live');
  await expect(dock(page)).toContainText('Carrito vacío');

  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  const field = page.getByLabel('Número del código de barras');
  await expect(field).toBeFocused();
  await field.fill('1234');
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByText('Escribe de 8 a 13 dígitos, sin espacios.')).toBeVisible();

  await field.fill(ALPURA.code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.locator('.scanner__card')).toContainText(ALPURA.name);
  // Announced to screen readers by the scanner's own live region.
  await expect(page.locator('.scanner [role="status"]')).toHaveText(
    `${ALPURA.name}, ${ALPURA.price}. Agregado a tu carrito.`,
  );
  await expect(dock(page)).toContainText('1 producto');
  await expect(dock(page)).toContainText(ALPURA.price);

  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(dock(page)).toContainText('Carrito vacío');
});

test('an unknown product is explained, with the next step', async ({ page }) => {
  await enterScanner(page);
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(UNKNOWN);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  const sheet = page.getByRole('dialog', { name: 'No encontramos este producto' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Seguir escaneando' }).click();
  await expect(sheet).toBeHidden();
});

test('without signal, scans wait on the phone and are added when it returns', async ({ page, context }) => {
  await enterScanner(page);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(ALPURA.code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.locator('.scanner__card')).toContainText('Guardado sin conexión');

  await context.setOffline(false);
  await expect(page.getByText('Agregamos el producto que escaneaste sin conexión')).toBeVisible();
  await expect(dock(page)).toContainText('1 producto');
});

test('produce help explains weighing at the packing area', async ({ page }) => {
  await enterScanner(page);
  await page.getByRole('button', { name: '¿Llevas fruta o verdura?' }).click();
  const sheet = page.getByRole('dialog', { name: '¿Llevas fruta o verdura?' });
  await expect(sheet).toContainText('área de empaque');
  await sheet.getByRole('button', { name: 'Seguir escaneando' }).click();
  await expect(sheet).toBeHidden();
});

test('closes the camera when the tab hides and reopens it without losing the visit', async ({ page }) => {
  await enterScanner(page);
  await expect(page.locator('.scanner__stage')).toHaveAttribute('data-camera', 'live');

  // Count the camera starts from here to prove the hidden tab really released the stream.
  await page.evaluate(() => {
    const media = navigator.mediaDevices;
    const original = media.getUserMedia.bind(media);
    let starts = 0;
    (window as unknown as { cameraStarts: () => number }).cameraStarts = () => starts;
    media.getUserMedia = (...args: Parameters<typeof original>) => {
      starts += 1;
      return original(...args);
    };
  });

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  // Back on screen the camera is theirs again: a new stream, the same visit.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { cameraStarts: () => number }).cameraStarts()))
    .toBe(1);
  await expect(page.locator('.scanner__stage')).toHaveAttribute('data-camera', 'live');
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(ALPURA.code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.locator('.scanner__card')).toContainText(ALPURA.name);
  await expect(dock(page)).toContainText('1 producto');
});

test('without a visit, the scanner asks to enter the store first', async ({ page }) => {
  // The scanner is a buyer screen: sign in, then open it without walking through a door QR.
  await signInBuyer(page);
  await page.goto('/escanear');
  await expect(page.getByRole('heading', { level: 1, name: 'Primero entra a la tienda' })).toBeVisible();
});
