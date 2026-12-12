import { expect, test, type Page } from '@playwright/test';
import { enterStore, signInBuyer, signInSeller } from '../support/roles';
import {
  box,
  expectAboveTheFold,
  expectInFlow,
  expectNoHorizontalOverflow,
  expectNoIntersection,
  viewport,
} from '../support/layout';

/**
 * #398: the demo notice is part of the layout on the tablet (834×1194) and desktop (1280×800)
 * widths — the `tablet` and `desktop` Playwright projects each run this spec. It never covers
 * the screen's title, the cart total or a primary action, for shopper and merchant screens, and
 * the collapsed strip stays a labelled 44 px+ row. The phone suite
 * (`e2e/demo-notice.spec.ts`) covers 360×780.
 */

const ALPURA = '7501055901425'; // $28.50; the demo discount charges MXN 0.01
const PHONE = '5512345678';

/** The two widths this spec is responsible for (one per project). */
const WIDTHS = [834, 1280] as const;

const notice = (page: Page) => page.locator('at-demo-notice');
const card = (page: Page) => notice(page).locator('.at-demo-notice__card');
const strip = (page: Page) => notice(page).locator('.at-demo-notice__strip');

async function scanByTyping(page: Page, code: string): Promise<void> {
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('dialog', { name: 'Escribe el código' })).toBeHidden();
}

/** The notice is in flow, above the fold and inside the screen's band. */
async function expectNoticeInFlow(page: Page): Promise<void> {
  await expect(notice(page)).toBeVisible();
  await expect(page.locator('.at-screen .at-band at-demo-notice')).toHaveCount(1);
  await expectInFlow(notice(page));
  await expectAboveTheFold(page, notice(page));
}

/** The width this project runs; `tablet` is 834 and `desktop` is 1280. */
const width = (page: Page): number => {
  const size = viewport(page);
  expect(WIDTHS).toContain(size.width);
  return size.width;
};

test('shopper screens keep the notice clear of the title, the total and the primary action', async ({
  page,
}) => {
  width(page);
  await signInBuyer(page);
  await enterStore(page, 'demo');
  const scannerHeading = page.getByRole('heading', { level: 1, name: 'Escanea tus productos' });
  await expect(scannerHeading).toBeFocused();
  // The camera scanner paints its own header; the notice still sits in flow under the title.
  await expect(notice(page)).toBeVisible();
  await expectInFlow(notice(page));
  await expectAboveTheFold(page, notice(page));
  await expectNoIntersection(notice(page), scannerHeading, 'the notice must not cover the scanner h1');
  await expectNoIntersection(notice(page), page.getByRole('link', { name: 'Ver carrito' }));

  await scanByTyping(page, ALPURA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
  await expectNoticeInFlow(page);
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));
  await expectNoIntersection(notice(page), page.locator('.cart__total').first());
  const pay = page.getByRole('button', { name: /^Pagar \$/ }).first();
  await expect(pay).toBeVisible();
  await expectNoIntersection(notice(page), pay, 'the notice must not cover the cart action');

  await pay.click();
  await expect(page).toHaveURL(/\/pagar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Paga con CoDi' })).toBeVisible();
  await expectNoticeInFlow(page);
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));
  await expectNoIntersection(notice(page), page.getByRole('button', { name: /^Pagar \$/ }).first());
  await expectNoHorizontalOverflow(page);

  // While the bank answers, the h1 and the screen's only action stay clear of the notice too.
  await page.getByLabel('Tu número celular').fill(PHONE);
  await page
    .getByRole('button', { name: /^Pagar \$/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' })).toBeFocused();
  await expectNoticeInFlow(page);
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));
  await expectNoIntersection(notice(page), page.getByRole('button', { name: 'Aprobar pago' }));
});

test('merchant screens keep the merchant notice clear of their title and primary action', async ({
  page,
}) => {
  width(page);
  await signInSeller(page);

  await page.goto('/panel');
  await expect(page.getByRole('heading', { level: 1, name: 'Cómo va tu tienda' })).toBeVisible();
  await expectNoticeInFlow(page);
  await expect(card(page)).toContainText('Estás en modo demostración');
  await expect(card(page)).not.toContainText('Tienda de demostración');
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));
  // The period control and the amount are the panel's primary content and action.
  await expectNoIntersection(notice(page), page.locator('.merchant-metrics__periods'));
  await expectNoIntersection(notice(page), page.locator('.merchant-metrics__amount').first());
  await expectNoHorizontalOverflow(page);

  // The notice follows the merchant journey: from the panel, the same app instance opens the
  // seller's team screen and the notice stays visible, in the new band.
  await page.getByRole('button', { name: 'Abrir el menú' }).click();
  const menu = page.getByRole('dialog', { name: 'Menú' });
  await expect(menu).toBeVisible();
  await menu.getByRole('link', { name: 'Equipo' }).click();
  await expect(page).toHaveURL(/\/alta\/equipo$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Tu equipo' })).toBeVisible();
  await expectNoticeInFlow(page);
  const add = page.getByRole('button', { name: 'Agregar revisor' });
  await expect(add).toBeVisible();
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));
  await expectNoIntersection(notice(page), add, 'the notice must not cover the primary action');
  await expectNoHorizontalOverflow(page);

  // A direct load of the staff screen reports the same store, so the notice follows the seller
  // instead of only surviving an in-app navigation.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu equipo' })).toBeVisible();
  await expectNoticeInFlow(page);
  await expect(card(page)).toContainText('Estás en modo demostración');
});

test('the collapsed strip is a labelled, full-width row that survives a reload', async ({ page }) => {
  width(page);
  await signInBuyer(page);
  await enterStore(page, 'demo');
  await scanByTyping(page, ALPURA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
  await expectNoticeInFlow(page);

  await notice(page).getByRole('button', { name: 'Ocultar el aviso' }).click();
  await expect(card(page)).toBeHidden();
  await expect(strip(page)).toBeVisible();
  await expect(strip(page)).toContainText('Modo demostración · pagos simulados');
  await expect(strip(page)).toBeFocused();
  const stripBox = await box(strip(page));
  expect(stripBox.height, 'the strip keeps a 44 px target').toBeGreaterThanOrEqual(44);

  // A full-width row of the notice, not a chip: it spans the band's content column, capped at
  // 40rem on the widest screens so a notice never becomes a full-screen banner.
  const bandContent = await page
    .locator('.at-screen .at-band')
    .first()
    .evaluate((band) => {
      const style = getComputedStyle(band);
      return band.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
  const expectedWidth = Math.min(bandContent, 40 * 16);
  expect(Math.abs(stripBox.width - expectedWidth), 'the strip fills the notice width').toBeLessThanOrEqual(2);
  const noticeBox = await box(notice(page));
  expect(Math.abs(stripBox.width - noticeBox.width), 'the strip uses the whole notice').toBeLessThanOrEqual(
    2,
  );
  // Start-aligned with the band's title, not floating at the window centre.
  const title = await box(page.getByRole('heading', { level: 1 }));
  expect(Math.abs(stripBox.x - title.x), 'the strip starts with the title').toBeLessThanOrEqual(2);
  await expectNoIntersection(notice(page), page.getByRole('heading', { level: 1 }));
  await expectNoHorizontalOverflow(page);

  // Reopening it keeps the keyboard on the collapse control.
  await strip(page).click();
  await expect(card(page)).toBeVisible();
  await expect(notice(page).getByRole('button', { name: 'Ocultar el aviso' })).toBeFocused();

  // The session keeps the collapse across a reload.
  await notice(page).getByRole('button', { name: 'Ocultar el aviso' }).click();
  await page.reload();
  await expect(strip(page)).toBeVisible();
});
