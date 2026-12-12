import { expect, test, type Page } from '@playwright/test';
import { enterStore, signInBuyer } from './support/roles';
import {
  box,
  expectAboveTheFold,
  expectInFlow,
  expectNoHorizontalOverflow,
  expectNoIntersection,
} from './support/layout';

/**
 * #398: the demo notice is part of the layout at the reference viewport (360×780), for shopper
 * and merchant screens alike. It sits in the screen header, under the title, so it never covers
 * the h1 or a primary action; collapsed it is a labelled, 44 px+ strip that reopens the full text
 * and lasts the browsing session. On the camera scanner it starts folded and the viewfinder moves
 * down while the card is open, so the camera content is never covered either. The tablet (834) and
 * desktop (1280) projects cover the same promise in `e2e/desktop/demo-notice.spec.ts`.
 */

const ALPURA = '7501055901425'; // $28.50; the demo discount charges MXN 0.01

const notice = (page: Page) => page.locator('at-demo-notice');
const card = (page: Page) => notice(page).locator('.at-demo-notice__card');
const strip = (page: Page) => notice(page).locator('.at-demo-notice__strip');
const collapse = (page: Page) => notice(page).getByRole('button', { name: 'Ocultar el aviso' });

async function scanByTyping(page: Page, code: string): Promise<void> {
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('dialog', { name: 'Escribe el código' })).toBeHidden();
}

/**
 * The notice is one instance, in flow and above the fold. Screens with the shared band seat it
 * inside `.at-band`; the camera scanner paints its own header, so there it lives next to its h1.
 */
async function expectNoticeInFlow(page: Page, inBand = true): Promise<void> {
  await expect(notice(page)).toBeVisible();
  await expect(notice(page)).toHaveCount(1);
  if (inBand) await expect(page.locator('.at-band at-demo-notice')).toHaveCount(1);
  await expectInFlow(notice(page));
  await expectAboveTheFold(page, notice(page));
  await expectNoHorizontalOverflow(page);
}

/**
 * The notice never sits on the camera viewfinder. The frame has a layout box even while the
 * camera state hides it, so it is measured without requiring visibility.
 */
const expectClearOfViewfinder = async (page: Page): Promise<void> => {
  const overlap = await page.evaluate(() => {
    const element = document.querySelector('at-demo-notice');
    const frame = document.querySelector('.scanner__frame');
    if (!element || !frame) return false;
    const a = element.getBoundingClientRect();
    const b = frame.getBoundingClientRect();
    return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  });
  expect(overlap, 'the notice must not sit on the camera viewfinder').toBe(false);
};

test('on the scanner the notice starts folded, never covers the camera, and a collapse lasts the session', async ({
  page,
}) => {
  // The store QR drops the signed-in buyer straight into the scanner (#341); the shell's notice
  // about the simulated store follows the visit there.
  await enterStore(page, 'demo');
  await expect(page).toHaveURL(/\/escanear$/);

  // The scanner's content is the camera: its notice starts as the labelled strip in the header
  // flow, clear of the title, the dock action and the viewfinder.
  await expect(strip(page)).toBeVisible();
  await expect(card(page)).toBeHidden();
  await expect(strip(page)).toContainText('Modo demostración · pagos simulados');
  const heading = page.getByRole('heading', { level: 1, name: 'Escanea tus productos' });
  await expect(heading).toBeVisible();
  await expectNoticeInFlow(page, false);
  // The scanner's fixed camera controls sit over everything below the heading, so the notice is
  // the first row of the heading block: above the title and always reachable.
  expect((await box(notice(page))).y, 'the notice sits above the scanner title').toBeLessThanOrEqual(
    (await box(heading)).y,
  );
  const stripBox = await box(strip(page));
  expect(stripBox.height, 'the strip keeps a 44 px target').toBeGreaterThanOrEqual(44);
  expect(stripBox.width, 'the strip is a full row, not a chip').toBeGreaterThanOrEqual(280);
  await expectNoIntersection(notice(page), heading, 'the strip must not cover the h1');
  const primary = page.getByRole('link', { name: 'Ver carrito' });
  await expect(primary).toBeVisible();
  await expectNoIntersection(notice(page), primary, 'the strip must not cover the primary action');
  await expectClearOfViewfinder(page);

  // Opening the full text keeps the card clear of the title, the action and the viewfinder (the
  // viewfinder moves down while the card is open).
  await strip(page).click();
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toContainText('Tienda de demostración');
  await expect(card(page)).toContainText('no se te cobra nada');
  await expect(collapse(page)).toBeFocused();
  await expectNoIntersection(notice(page), heading);
  await expectNoIntersection(notice(page), primary);
  await expectClearOfViewfinder(page);

  // A real click folds it again and keeps the keyboard on the strip.
  await collapse(page).click();
  await expect(card(page)).toBeHidden();
  await expect(strip(page)).toBeFocused();
  await expectClearOfViewfinder(page);

  // The rest of the visit keeps the strip (same browsing session), also after a reload.
  await scanByTyping(page, ALPURA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
  await expect(strip(page)).toBeVisible();
  await page.reload();
  await expect(strip(page)).toBeVisible();

  // One tap reopens the full text and keeps the keyboard on the collapse control.
  await strip(page).click();
  await expect(card(page)).toBeVisible();
  await expect(collapse(page)).toBeFocused();
});

test('the cart and the pay screen keep the expanded notice clear of the total and the primary action', async ({
  page,
}) => {
  await enterStore(page, 'demo');
  // The scanner folds the notice, but the rest of the shopper journey shows the full card.
  await scanByTyping(page, ALPURA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
  await expect(card(page)).toBeVisible();
  await expectNoticeInFlow(page);
  await expectNoIntersection(notice(page), page.locator('.cart__total').first());
  await expectNoIntersection(notice(page), page.getByRole('button', { name: /^Pagar \$/ }).first());

  await page
    .getByRole('button', { name: /^Pagar \$/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/pagar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Paga con CoDi' })).toBeVisible();
  await expect(card(page)).toBeVisible();
  await expectNoticeInFlow(page);
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));
  await expectNoIntersection(notice(page), page.getByRole('button', { name: /^Pagar \$/ }).first());
});

test('at 200 % text the notice stays in flow, keeps its way out clickable and never widens the page', async ({
  page,
}) => {
  await enterStore(page, 'demo');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  // The scanner starts folded at any text size; the strip is in flow, in the header, clear of the h1.
  await expect(strip(page)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea tus productos' })).toBeVisible();
  await expectInFlow(notice(page));
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));
  await expectNoHorizontalOverflow(page);

  // Opening the tall card does not put its way out of reach: "Ocultar el aviso" owns the card's
  // first row, so a real pointer click works even with the scanner's fixed dock at the bottom.
  await strip(page).click();
  await expect(card(page)).toBeVisible();
  const collapseButton = collapse(page);
  await expect(collapseButton).toBeInViewport();
  await collapseButton.click();
  await expect(strip(page)).toBeVisible();
  expect((await box(strip(page))).height).toBeGreaterThanOrEqual(44);
  await expectNoHorizontalOverflow(page);
});

test('pages that are not a store, like the landing page, show no demo notice', async ({ page }) => {
  await signInBuyer(page);
  await expect(page.locator('at-demo-notice')).toBeHidden();
});
