import { expect, test, type Page } from '@playwright/test';
import { signInBuyer } from './support/roles';

/** Fails the test on any console error or uncaught exception. */
const watchErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
};

/** Waits until the service worker has installed the shell and taken over. */
const waitForServiceWorker = (page: Page) =>
  expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state), {
      timeout: 10_000,
    })
    .toBe('activated');

test('home: the landing explains how to start, with the heading focused', async ({ page }) => {
  const errors = watchErrors(page);
  // The shopper landing is a buyer screen now (ADR-0020): the demo buyer signs in first.
  await signInBuyer(page);
  const heading = page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page).toHaveTitle('Escanea el QR de la entrada · Al Tiro');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX');
  expect(errors).toEqual([]);
});

test('routing: an unknown address offers a way home without reloading the page', async ({ page }) => {
  // "Ir al inicio" points at the buyer home, which needs the buyer session.
  await signInBuyer(page);
  await page.goto('/no-existe');
  await expect(page.getByRole('heading', { level: 1, name: 'No encontramos esta página' })).toBeFocused();
  await page.evaluate(() => Object.assign(window, { sameDocument: true }));

  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/tiendas');
  expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'No encontramos esta página' })).toBeVisible();
});

test('install: manifest, icons and an active service worker', async ({ page, request }) => {
  await signInBuyer(page);
  await page.goto('/tiendas');
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = (await (await request.get(manifestHref ?? '')).json()) as {
    id: string;
    start_url: string;
    display: string;
    icons: { src: string; sizes: string; purpose: string }[];
  };
  expect(manifest).toMatchObject({ id: '/', start_url: '/', display: 'standalone' });
  for (const need of [
    { sizes: '192x192', purpose: 'any' },
    { sizes: '512x512', purpose: 'any' },
    { sizes: '512x512', purpose: 'maskable' },
  ]) {
    expect(manifest.icons).toContainEqual(expect.objectContaining(need));
  }
  for (const icon of manifest.icons) {
    const response = await request.get(icon.src);
    expect(response.ok(), icon.src).toBe(true);
  }
  await waitForServiceWorker(page);
});

test('offline: after one visit the app opens without a connection and says so', async ({ page, context }) => {
  // Sign in while there is signal: the visit needs the account, the offline part needs the shell.
  await signInBuyer(page);
  await page.goto('/tiendas');
  await waitForServiceWorker(page);
  await page.reload();
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  await context.setOffline(true);
  await expect(page.getByRole('status').filter({ hasText: 'Sin conexión' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-connectivity', 'offline');

  await page.goto('/s/demo');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByRole('status').filter({ hasText: 'Conexión recuperada' })).toBeVisible();
});

test('api: the PWA reaches the API on its own origin', async ({ request }) => {
  const response = await request.post('/v1/sessions', { data: { storeCode: 'demo' } });
  expect(response.status()).toBe(201);
  expect(await response.json()).toMatchObject({ store: { name: 'Súper Al Tiro Demo' } });
});
