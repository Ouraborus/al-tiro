import { expect, test, type Locator, type Page } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from '../support/merchant';
import { expectNoAxeViolations } from '../support/axe';
import { box, expectAboveTheFold, expectNoHorizontalOverflow, viewport } from '../support/layout';
import { enterStore, signInBuyer } from '../support/roles';

/**
 * The access and public screens at tablet and desktop (#368): the form card, the reading column,
 * the not-found message and the store card all sit in a centred column without changing the phone
 * layout. The store QR drops a signed-in buyer into scan mode (#341), so its card is checked on the
 * one screen a buyer can still see: the open visit in another store.
 */

/** Every width the responsive foundation promises, not only the two project viewports (#367). */
const WIDTHS = [768, 834, 1024, 1280, 1440] as const;

const widthFor = (width: number): number => (width >= 1024 ? 800 : 1194);

/** No page may scroll sideways at any promised width. */
const expectNoOverflowAtEveryWidth = async (page: Page): Promise<void> => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: widthFor(width) });
    await expectNoHorizontalOverflow(page);
  }
};

/** Asserts that the element is horizontally centred in the window and returns its width. */
const expectCentred = async (page: Page, locator: Locator): Promise<number> => {
  const { width } = viewport(page);
  const rect = await box(locator);
  const left = rect.x;
  const right = width - (rect.x + rect.width);
  expect(Math.abs(left - right), 'centred in the window').toBeLessThanOrEqual(2);
  return rect.width;
};

test('the landing hero offers "Probar la demo" above the fold at tablet and desktop (#399)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();

  // The primary hero action is visible without scrolling at both wide viewports, and it opens the
  // login with the four demo accounts already expanded.
  const hero = page.locator('.landing__hero-copy');
  const demo = hero.getByRole('link', { name: 'Probar la demo' });
  await expect(demo).toBeVisible();
  await expectAboveTheFold(page, demo);
  await expect(demo).toHaveAttribute('href', '/entrar?cuentas=abiertas');
  await expect(hero.getByRole('link', { name: 'Inicio' })).toBeVisible();
  // The quiet third action (#418) opens the judges' guide in the same page and stays in the hero.
  const guide = hero.getByRole('link', { name: 'Guía de pruebas' });
  await expect(guide).toBeVisible();
  await expectAboveTheFold(page, guide);
  await expect(guide).toHaveAttribute('href', '#pruebas');
  await expect(guide).toHaveAttribute('data-router', 'off');
  await expectNoHorizontalOverflow(page);

  await demo.click();
  await expect(page).toHaveURL(/\/entrar\?cuentas=abiertas$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await expect(page.locator('at-demo-accounts .at-demo-accounts__card')).toBeVisible();
});

test('"El mercado" is a 2×2 ledger on desktop and one column on tablet, without overflow (#419)', async ({
  page,
}) => {
  // Measure the settled layout: the scroll-driven reveal translates tiles until they enter view, so
  // reduced motion keeps the box assertions deterministic (the screenshots and axe use it too).
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const section = page.locator('.landing__market');
  await expect(section.getByRole('heading', { level: 2, name: 'El mercado' })).toBeVisible();
  await expect(section.locator('.landing__market-figure')).toHaveCount(4);
  await section.scrollIntoViewIfNeeded();

  const { width } = viewport(page);
  const cards = section.locator('.landing__market-figure');
  const [first, second, third] = await Promise.all([box(cards.nth(0)), box(cards.nth(1)), box(cards.nth(2))]);
  if (width >= 900) {
    // 2×2 from the landing's 900 px breakpoint: the first two tiles share a row, the third starts
    // the next one, and the second sits to the right of the first.
    expect(Math.abs(first.y - second.y)).toBeLessThanOrEqual(1);
    expect(second.x).toBeGreaterThan(first.x + first.width - 1);
    expect(third.y).toBeGreaterThan(first.y + first.height - 1);
  } else {
    // Tablet at 834 px keeps the phone's single column.
    expect(second.y).toBeGreaterThan(first.y + first.height - 1);
    expect(Math.abs(second.x - first.x)).toBeLessThanOrEqual(1);
  }
  // The section never pushes the page sideways at any promised width, and it is axe-clean.
  await expectNoOverflowAtEveryWidth(page);
  // Audit the reduced-motion state so the scroll-driven reveal cannot leave the note mid-fade.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expectNoAxeViolations(page, '#mercado');
});

test('/entrar is a 28rem card under the full-bleed band and the switcher works from the keyboard', async ({
  page,
}) => {
  await page.goto('/entrar');
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  // The band still runs edge to edge; the card, not the band, is what narrows.
  const { width } = viewport(page);
  const band = await box(page.locator('.merchant-auth > .at-band'));
  expect(band.x).toBeLessThanOrEqual(0.5);
  expect(band.width).toBeGreaterThanOrEqual(width - 1);

  const cardWidth = await expectCentred(page, page.locator('.merchant-auth__content'));
  expect(cardWidth).toBeLessThanOrEqual(28 * 16 + 1);
  expect(cardWidth).toBeGreaterThanOrEqual(28 * 16 - 2);
  await expectAboveTheFold(page, page.getByRole('button', { name: 'Entrar' }));

  // Switching modes is a real button: focus it and press Enter like a keyboard user would.
  await page.getByRole('button', { name: 'Todavía no tengo cuenta' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Crea tu cuenta' })).toBeVisible();
  await expect(page.getByLabel('Tu nombre')).toBeVisible();

  await page.getByRole('button', { name: 'Ya tengo cuenta' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await expect(page.getByLabel('Correo electrónico')).toBeVisible();

  await expectNoOverflowAtEveryWidth(page);
});

test('/privacidad is a 40rem reading column with a comfortable measure', async ({ page }) => {
  await page.goto('/privacidad');
  await expect(page.getByRole('heading', { level: 1, name: 'Aviso de privacidad' })).toBeVisible();

  const columnWidth = await expectCentred(page, page.locator('.privacy__content'));
  expect(columnWidth).toBeLessThanOrEqual(40 * 16 + 1);
  expect(columnWidth).toBeGreaterThanOrEqual(40 * 16 - 2);

  // Every paragraph stays within a 70ch measure (the screen itself caps them at 60ch).
  const withinMeasure = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.cssText = 'position: absolute; visibility: hidden; inline-size: 70ch;';
    document.body.append(probe);
    const limit = probe.getBoundingClientRect().width;
    probe.remove();
    const paragraphs = [...document.querySelectorAll('.privacy__text')];
    return {
      count: paragraphs.length,
      allInside: paragraphs.every((node) => node.getBoundingClientRect().width <= limit + 1),
    };
  });
  expect(withinMeasure.count).toBeGreaterThan(0);
  expect(withinMeasure.allInside, 'paragraph measure ≤ 70ch').toBe(true);

  await expectNoOverflowAtEveryWidth(page);
});

test('the not-found screen is a centred message with a compact way back', async ({ page }) => {
  await page.goto('/no-existe');
  await expect(page.getByRole('heading', { level: 1, name: 'No encontramos esta página' })).toBeVisible();

  await expectCentred(page, page.locator('.shell-message > at-error-state'));

  const back = page.getByRole('link', { name: 'Ir al inicio' });
  await expect(back).toHaveAttribute('href', '/tiendas');
  // A real target, not the shared full-width stack stretched across the message column.
  const backBox = await box(back);
  expect(backBox.width).toBeLessThanOrEqual(16 * 16);

  await expectNoOverflowAtEveryWidth(page);
});

test('/s/:storeCode centres the store card and keeps the primary action above the fold', async ({ page }) => {
  // A second store makes the open demonstration visit a decision the buyer has to see, instead of
  // the QR silently replacing the cart (#341).
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `dueno-${suffix}@ejemplo.mx`);
  const otherCode = await createStore(page, `Abarrotes ${suffix}`, null);
  await signInBuyer(page);

  await enterStore(page, 'demo');
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill('7501055901425');
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('navigation', { name: 'Ver carrito' })).toContainText('1 producto');

  await page.goto(`/s/${otherCode}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Tu compra sigue abierta' })).toBeVisible();

  const contentWidth = await expectCentred(page, page.locator('.store-entry__content'));
  expect(contentWidth).toBeLessThanOrEqual(40 * 16 + 1);

  const cardWidth = await expectCentred(page, page.locator('.store-entry__content > .at-bezel'));
  expect(cardWidth).toBeLessThanOrEqual(32 * 16 + 1);

  // The reference laptop: the way forward is on screen without scrolling.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expectAboveTheFold(page, page.getByRole('link', { name: 'Seguir comprando' }));

  await expectNoOverflowAtEveryWidth(page);
});
