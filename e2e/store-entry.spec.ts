import { expect, test, type Page } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';
import { enterStore, signInBuyer } from './support/roles';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const scannerHeading = (page: Page) => heading(page, 'Escanea tus productos');

test("the buyer's home lists the stores and a signed-in buyer lands in the scanner from the QR", async ({
  page,
}) => {
  await signInBuyer(page);

  // #341: the directory is the buyer's store list, with the demonstration badge where it applies.
  await expect(page.getByRole('heading', { level: 2, name: 'Tiendas' })).toBeVisible();
  const demo = page.getByRole('link', { name: /Súper Al Tiro Demo/ });
  await expect(demo).toHaveAttribute('href', '/s/demo');
  await expect(demo).toContainText('Demostración');

  // The acceptance journey: buyer signs in -> opens /s/demo -> lands on /escanear.
  await enterStore(page, 'demo');
  await expect(page).toHaveURL(/\/escanear$/);
  await expect(scannerHeading(page)).toBeFocused();
  // The first scanner screen says which store the buyer is in (#341).
  await expect(page.getByRole('status').filter({ hasText: 'Estás en Súper Al Tiro Demo' })).toContainText(
    'Estás en Súper Al Tiro Demo',
  );
});

test('the same store QR keeps the open visit and returns to the scanner', async ({ page }) => {
  await enterStore(page, 'demo');
  await expect(scannerHeading(page)).toBeVisible();

  await page.goto('/s/demo');
  await expect(page).toHaveURL(/\/escanear$/);
  await expect(scannerHeading(page)).toBeFocused();
  // No intermediate screen sits between the QR and scan mode.
  await expect(page.getByRole('button', { name: 'Empezar a escanear' })).toHaveCount(0);
});

test('a visit open in another store asks before replacing it', async ({ page }) => {
  // A second store registered the way any merchant does, so the shopper really has another store
  // to go to and the test does not depend on a seeded fixture (#341, #340).
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `dueno-${suffix}@ejemplo.mx`);
  const otherCode = await createStore(page, `Abarrotes ${suffix}`, null);
  await signInBuyer(page);

  await enterStore(page, 'demo');
  // One product in the demo store's cart, as if the buyer had been scanning there.
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill('7501055901425');
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('navigation', { name: 'Ver carrito' })).toContainText('1 producto');

  // The buyer now scans another store's QR: the open cart is a decision, not something to drop.
  await page.goto(`/s/${otherCode}`);
  await expect(heading(page, 'Tu compra sigue abierta')).toBeFocused();
  await expect(page.getByText('Súper Al Tiro Demo')).toBeVisible();
  await expect(page.getByText('1 producto')).toBeVisible();
  const keep = page.getByRole('link', { name: 'Seguir comprando' });
  await expect(keep).toHaveAttribute('href', '/escanear');

  // Starting over opens the scanned store and lands in its scanner.
  await page.getByRole('button', { name: 'Empezar una compra nueva' }).click();
  await expect(page).toHaveURL(/\/escanear$/);
  await expect(page.locator('.scanner__chip')).toHaveText(new RegExp(`Abarrotes ${suffix}`));
});

test('unknown store: says so and offers the way home', async ({ page }) => {
  await signInBuyer(page);
  await page.goto('/s/no-existe');
  await expect(heading(page, 'No encontramos esta tienda')).toBeFocused();
  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(heading(page, 'Escanea el QR de la entrada')).toBeVisible();
});

test('no connection at the door: explains it and enters the scanner as soon as the signal returns', async ({
  page,
  context,
}) => {
  // Sign in while there is signal, then lose it before opening the door.
  await signInBuyer(page);
  await page.goto('/tiendas');
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state))
    .toBe('activated');

  await context.setOffline(true);
  await page.goto('/s/demo');
  await expect(heading(page, 'Necesitas conexión para entrar')).toBeVisible();

  await context.setOffline(false);
  await expect(page).toHaveURL(/\/escanear$/);
  await expect(scannerHeading(page)).toBeVisible();
});
