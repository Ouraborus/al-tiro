import { expect, test, type Page } from '@playwright/test';
import { enterStore, signInBuyer } from './support/roles';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

test('first visit: the QR opens the store, explains the flow and asks for the camera in context', async ({
  page,
}) => {
  // The door QR needs the buyer account now (ADR-0020): `enterStore` signs in and comes back.
  await enterStore(page, 'demo');
  await expect(heading(page, 'Compra sin hacer fila')).toBeFocused();
  await expect(page).toHaveTitle('Entrada · Al Tiro');
  await expect(page.getByText('Súper Al Tiro Demo')).toBeVisible();
  await expect(page.getByRole('list').getByRole('listitem')).toHaveCount(3);
  const start = page.getByRole('button', { name: 'Empezar a escanear' });
  await expect(start).toBeInViewport();
  await expect(start).toHaveAccessibleDescription(/permiso para usar la cámara/);
  await expect(page.getByText('Te pediremos permiso para usar la cámara')).toBeInViewport();
  await start.click();
  await expect(page).toHaveURL(/\/escanear$/);
});

test('return visit: the same QR resumes the open visit, or starts a new one', async ({ page }) => {
  await enterStore(page, 'demo');
  await expect(heading(page, 'Compra sin hacer fila')).toBeVisible();
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await expect(page).toHaveURL(/\/escanear$/);

  await page.goto('/s/demo');
  await expect(heading(page, 'Tu compra sigue abierta')).toBeFocused();
  await expect(page.getByText('Tu carrito', { exact: true })).toBeVisible();
  await expect(page.getByText('Vacío')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Seguir comprando' })).toHaveAttribute('href', '/escanear');

  await page.getByRole('button', { name: 'Empezar una compra nueva' }).click();
  await expect(heading(page, 'Compra sin hacer fila')).toBeVisible();
  // Seen before: the steps fold away behind one tap.
  await expect(page.getByText('¿Cómo funciona?')).toBeVisible();
  await expect(page.getByRole('list')).toBeHidden();
});

test('unknown store: says so and offers the way home', async ({ page }) => {
  await signInBuyer(page);
  await page.goto('/s/no-existe');
  await expect(heading(page, 'No encontramos esta tienda')).toBeFocused();
  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(heading(page, 'Escanea el QR de la entrada')).toBeVisible();
});

test('no connection at the door: explains it and enters as soon as the signal returns', async ({
  page,
  context,
}) => {
  // Sign in while there is signal, then lose it before opening the door.
  await signInBuyer(page);
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state))
    .toBe('activated');

  await context.setOffline(true);
  await page.goto('/s/demo');
  await expect(heading(page, 'Necesitas conexión para entrar')).toBeVisible();

  await context.setOffline(false);
  await expect(heading(page, 'Compra sin hacer fila')).toBeVisible();
});
