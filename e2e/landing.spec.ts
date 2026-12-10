import { expect, test } from '@playwright/test';
import { signInBuyer } from './support/roles';

/**
 * The public presentation page at `/` (#362): what Al Tiro is, the demo accounts for the judges
 * and the "Inicio" button into the platform. The buyer home moved to `/tiendas`, so every
 * sign-in and menu link that meant "home" lands there now.
 *
 * The test API runs without `MEDIA_PATH`, exactly like a deployment with no media: the videos
 * section must be absent, not an empty player. Media itself is covered by the API tests, which
 * use a temporary directory with tiny fixture files.
 */
test('a visitor understands Al Tiro and reaches the login in one tap', async ({ page }) => {
  await page.goto('/');

  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();
  await expect(
    page.getByText(
      'Tu teléfono es la caja. Pagas desde tu banco y el dinero llega directo a la cuenta de la tienda.',
    ),
  ).toBeVisible();

  // The hero's primary action is visible without scrolling at 360×780.
  const inicio = page.locator('.landing__hero-copy').getByRole('link', { name: 'Inicio' });
  await expect(inicio).toBeInViewport();
  await expect(inicio).toHaveAttribute('href', '/entrar');

  // The hero image is a real WebP with explicit dimensions, so nothing shifts around it.
  const hero = page.locator('.landing__phone-image');
  await expect(hero).toHaveAttribute('width', '262');
  await expect(hero).toHaveAttribute('height', '570');
  await expect(hero).toHaveAttribute('fetchpriority', 'high');
  await expect(hero).toHaveAttribute('src', '/landing/hero-receipt.webp');

  // The paid moment loops on its stage: muted, decorative, with a poster of the same frame.
  const loop = page.locator('.landing__loop');
  await expect(loop).toHaveAttribute('poster', '/landing/celebrate-poster.webp');
  await expect(loop).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('.landing__step-art')).toHaveCount(3);

  // The four demo accounts and the shared password are published for the judges.
  await expect(page.getByText('comprador@al-tiro.mx')).toBeVisible();
  await expect(page.getByText('demo@al-tiro.mx')).toBeVisible();
  await expect(page.getByText('revisor@al-tiro.mx')).toBeVisible();
  await expect(page.getByText('admin@al-tiro.mx')).toBeVisible();
  await expect(page.getByText('al-tiro-demo')).toBeVisible();

  // No media configured on this deployment: the section is not rendered at all.
  await expect(page.locator('.landing__videos-section')).toHaveCount(0);

  await page.screenshot({ path: 'docs/screenshots/landing.png', fullPage: true, scale: 'css' });

  await inicio.click();
  await expect(page).toHaveURL(/\/entrar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  // Desktop: the same page, two columns from 900 px.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();
  await expect(page.locator('.landing__stage')).toBeInViewport();
  await page.screenshot({ path: 'docs/screenshots/landing-desktop.png', fullPage: true, scale: 'css' });
});

test('a buyer signs in and lands on the new home, /tiendas', async ({ page }) => {
  await signInBuyer(page);

  await expect(page).toHaveURL(/\/tiendas$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' })).toBeVisible();
  await expect(page.locator('.home__store').first()).toBeVisible();
});

test('a signed-in account can come back to the presentation and Inicio adapts', async ({ page }) => {
  await signInBuyer(page);
  await page.goto('/');

  // `/` never redirects a signed-in person: the presentation stays public (#362).
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();
  // With an account hint, Inicio goes to the role home instead of the login.
  await expect(page.getByRole('link', { name: 'Inicio' }).first()).toHaveAttribute('href', '/tiendas');
  await expect(page.getByRole('link', { name: 'Inicio' }).first()).toBeInViewport();
});
