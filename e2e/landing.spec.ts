import { expect, test } from '@playwright/test';
import { expectAboveTheFold, expectNoHorizontalOverflow } from './support/layout';
import { signInBuyer } from './support/roles';

/**
 * The public presentation page at `/` (#362): what Al Tiro is, the demo accounts for the judges
 * and the two hero actions into the platform: "Probar la demo" (#399), which opens the one login
 * with the four published accounts visible, and the role-aware "Inicio". The buyer home moved to
 * `/tiendas`, so every sign-in and menu link that meant "home" lands there now.
 *
 * The test API runs without `MEDIA_PATH`, exactly like a deployment with no media: the videos
 * section must be absent, not an empty player. Media itself is covered by the API tests, which
 * use a temporary directory with tiny fixture files. The video-present case below stubs the
 * endpoint so the landing can be tested without committing a video to the repository.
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

  // The hero's primary action is "Probar la demo" (#399): a 56 px pill, visible without scrolling
  // at 360×780, and it opens the login with the demo accounts expanded.
  const hero = page.locator('.landing__hero-copy');
  const demo = hero.getByRole('link', { name: 'Probar la demo' });
  await expect(demo).toBeVisible();
  await expectAboveTheFold(page, demo);
  await expect(demo).toHaveAttribute('href', '/entrar?cuentas=abiertas');
  expect((await demo.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  // "Inicio" stays next to it in the hero, and the band's top row keeps its own way in.
  const inicio = hero.getByRole('link', { name: 'Inicio' });
  await expectAboveTheFold(page, inicio);
  await expect(inicio).toHaveAttribute('href', '/entrar');
  await expect(page.locator('.landing__top').getByRole('link', { name: 'Inicio' })).toHaveAttribute(
    'href',
    '/entrar',
  );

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

  // The demo action lands on the login with the four accounts open, in the page flow.
  await demo.click();
  await expect(page).toHaveURL(/\/entrar\?cuentas=abiertas$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  const accountsCard = page.locator('at-demo-accounts .at-demo-accounts__card');
  await expect(accountsCard).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Comprador: comprador@al-tiro.mx. Llenar el acceso con esta cuenta' }),
  ).toBeVisible();
  await expect(page.locator('at-demo-accounts .at-demo-accounts__chip')).toBeHidden();

  // The address is a normal history entry: back returns to the presentation, and the plain
  // "Inicio" still lands on the login without the flag.
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await hero.getByRole('link', { name: 'Inicio' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  // Desktop: the same page, two columns from 900 px.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();
  await expect(page.locator('.landing__stage')).toBeInViewport();
  await expectAboveTheFold(page, hero.getByRole('link', { name: 'Probar la demo' }));
  await page.screenshot({ path: 'docs/screenshots/landing-desktop.png', fullPage: true, scale: 'css' });
});

test('the videos section lists the manifest entry when the deployment has media (#362)', async ({ page }) => {
  await page.route('**/v1/landing/videos', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          title: 'Así funciona Al Tiro',
          src: '/media/landing/al-tiro.mp4',
          poster: '/media/landing/al-tiro.jpg',
          captions: '/media/landing/al-tiro.es.vtt',
        },
      ]),
    }),
  );

  await page.goto('/');

  const section = page.locator('.landing__videos-section');
  await expect(section).toBeVisible();
  await expect(section.getByRole('heading', { level: 2, name: 'Míralo en acción' })).toBeVisible();
  await expect(section.locator('.landing__video-title')).toHaveText('Así funciona Al Tiro');

  // The listed entry is the final video, with its poster and caption track, behind the play facade.
  const player = section.locator('video.landing__video-player');
  await expect(player).toHaveCount(1);
  await expect(player.locator('source')).toHaveAttribute('src', '/media/landing/al-tiro.mp4');
  await expect(player).toHaveAttribute('poster', '/media/landing/al-tiro.jpg');
  await expect(player.locator('track')).toHaveAttribute('src', '/media/landing/al-tiro.es.vtt');
  await expect(section.getByRole('button', { name: 'Reproducir: Así funciona Al Tiro' })).toBeVisible();
});

test('the landing keeps its hero actions inside the column at 200 % text (#399)', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });

  // Both actions stay visible and wrap inside their column instead of scrolling the page sideways.
  const hero = page.locator('.landing__hero-copy');
  await expect(hero.getByRole('link', { name: 'Probar la demo' })).toBeVisible();
  await expect(hero.getByRole('link', { name: 'Inicio' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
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
  await expectAboveTheFold(page, page.getByRole('link', { name: 'Inicio' }).first());
  // The demo action always opens the published accounts: the login itself forwards a session.
  await expect(page.getByRole('link', { name: 'Probar la demo' })).toHaveAttribute(
    'href',
    '/entrar?cuentas=abiertas',
  );
});
