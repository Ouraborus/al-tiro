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
 * and lasts the browsing session. The tablet (834) and desktop (1280) projects cover it in
 * `e2e/desktop/demo-notice.spec.ts`.
 */

const ALPURA = '7501055901425'; // $28.50; the demo discount charges MXN 0.01

const notice = (page: Page) => page.locator('at-demo-notice');
const card = (page: Page) => notice(page).locator('.at-demo-notice__card');
const strip = (page: Page) => notice(page).locator('.at-demo-notice__strip');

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

test('the demo notice sits in the header, never over the title or the cart action, and a collapse lasts the session', async ({
  page,
}) => {
  // The store QR drops the signed-in buyer straight into the scanner (#341); the shell's notice
  // about the simulated store follows the visit there.
  await enterStore(page, 'demo');
  await expect(page).toHaveURL(/\/escanear$/);

  // Notice and screen title both visible, in that order, without touching.
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toContainText('Tienda de demostración');
  await expect(card(page)).toContainText('no se te cobra nada');
  await expect(strip(page)).toBeHidden();
  const heading = page.getByRole('heading', { level: 1, name: 'Escanea tus productos' });
  await expect(heading).toBeVisible();
  await expectNoticeInFlow(page, false);
  await expectNoIntersection(notice(page), heading, 'the notice must not cover the h1');
  const noticeBox = await box(notice(page));
  const headingBox = await box(heading);
  expect(noticeBox.y, 'the notice is below the title').toBeGreaterThanOrEqual(
    headingBox.y + headingBox.height,
  );

  // The primary action of the scanner is the dock's way to the cart: the notice stays clear of it.
  const primary = page.getByRole('link', { name: 'Ver carrito' });
  await expect(primary).toBeVisible();
  await expectNoIntersection(notice(page), primary, 'the notice must not cover the primary action');

  // Collapsed: a labelled, full-width strip in the flow, focused, never a tiny "Demo" chip.
  await notice(page).getByRole('button', { name: 'Ocultar el aviso' }).click();
  await expect(card(page)).toBeHidden();
  await expect(strip(page)).toBeVisible();
  await expect(strip(page)).toContainText('Modo demostración · pagos simulados');
  await expect(strip(page)).toBeFocused();
  const stripBox = await box(strip(page));
  expect(stripBox.height, 'the strip keeps a 44 px target').toBeGreaterThanOrEqual(44);
  expect(stripBox.width, 'the strip is a full row, not a chip').toBeGreaterThanOrEqual(280);
  await expectInFlow(notice(page));
  await expectNoIntersection(notice(page), heading, 'the collapsed strip must not cover the h1');
  await expectNoIntersection(notice(page), primary, 'the collapsed strip must not cover the action');

  // The rest of the visit keeps the strip; a reload (same browsing session) does too.
  await scanByTyping(page, ALPURA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
  await expect(strip(page)).toBeVisible();
  await page.reload();
  await expect(strip(page)).toBeVisible();

  // One tap on the strip reopens the full text and keeps the keyboard on the collapse control.
  await strip(page).click();
  await expect(card(page)).toBeVisible();
  await expect(notice(page).getByRole('button', { name: 'Ocultar el aviso' })).toBeFocused();
});

test('the cart and the pay screen keep the notice clear of the total and the primary action', async ({
  page,
}) => {
  await enterStore(page, 'demo');
  await scanByTyping(page, ALPURA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
  await expectNoticeInFlow(page);
  await expectNoIntersection(notice(page), page.locator('.cart__total').first());
  await expectNoIntersection(notice(page), page.getByRole('button', { name: /^Pagar \$/ }).first());

  await page
    .getByRole('button', { name: /^Pagar \$/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/pagar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Paga con CoDi' })).toBeVisible();
  await expectNoticeInFlow(page);
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));
  await expectNoIntersection(notice(page), page.getByRole('button', { name: /^Pagar \$/ }).first());
});

test('at 200 % text the notice stays in flow and never widens the page', async ({ page }) => {
  await enterStore(page, 'demo');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  // 200 % text can push a tall notice below the first screen; it still must be in flow, inside the
  // header and out of the h1's way, and the page still must not scroll sideways.
  await expect(notice(page)).toBeVisible();
  // The font grew while the scanner was still mounting; wait for the settled screen (title and a
  // placed notice) before measuring, so both boxes come from the same layout.
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea tus productos' })).toBeVisible();
  await expect(page.locator('.scanner__heading at-demo-notice')).toHaveCount(1);
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await expectInFlow(notice(page));
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));

  // The collapsed strip grows with the text and keeps its 44 px target; nothing overflows.
  await expect(card(page)).toBeVisible();
  // At this size the card is taller than the viewport and the scanner's fixed dock can sit over
  // its control while it is scrolled: a keyboard user activates it from the button exactly like
  // this (focus then Enter), so that is the interaction under test.
  const collapseButton = notice(page).getByRole('button', { name: 'Ocultar el aviso' });
  await collapseButton.focus();
  await page.keyboard.press('Enter');
  await expect(strip(page)).toBeVisible();
  expect((await box(strip(page))).height).toBeGreaterThanOrEqual(44);
  await expectNoHorizontalOverflow(page);
});

test('pages that are not a store, like the landing page, show no demo notice', async ({ page }) => {
  await signInBuyer(page);
  await expect(page.locator('at-demo-notice')).toBeHidden();
});
