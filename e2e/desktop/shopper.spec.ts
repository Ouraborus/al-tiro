import { expect, test, type Locator, type Page } from '@playwright/test';
import { enterStore, signInBuyer } from '../support/roles';
import {
  box,
  collapseDemoNotice,
  expectAboveTheFold,
  expectNoHorizontalOverflow,
  viewport,
} from '../support/layout';

/**
 * The shopper journey on an iPad portrait (`tablet`) and a laptop (`desktop`), #369. Every screen
 * is the phone screen with a wider composition: the directory is a card grid, the camera stays a
 * contained frame, the cart gets a sticky summary aside, the payment ticket opens sideways and the
 * receipt stays a small object. The phone suite remains the reference for the journey itself.
 */

const ALPURA = '7501055901425'; // $28.50; the demo discount charges MXN 0.01
const PHONE = '5512345678';
const WIDTHS = [768, 834, 1024, 1280, 1440] as const;

async function scanByTyping(page: Page, code: string): Promise<void> {
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('dialog', { name: 'Escribe el código' })).toBeHidden();
}

async function reachScanner(page: Page): Promise<void> {
  await enterStore(page, 'demo');
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea tus productos' })).toBeFocused();
}

async function reachCart(page: Page): Promise<void> {
  await reachScanner(page);
  await scanByTyping(page, ALPURA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
}

async function reachCheckout(page: Page): Promise<void> {
  await reachCart(page);
  await page.getByRole('button', { name: 'Pagar $0.01' }).click();
  await expect(page).toHaveURL(/\/pagar$/);
  await expect(page.getByLabel('Tu número celular')).toBeVisible();
}

async function reachReceipt(page: Page): Promise<void> {
  await reachCheckout(page);
  await page.getByLabel('Tu número celular').fill(PHONE);
  await page.getByRole('button', { name: 'Pagar $0.01 con CoDi' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' })).toBeFocused();
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page).toHaveURL(/\/comprobante$/, { timeout: 5_000 });
  await expect(page.getByRole('heading', { level: 1, name: '¡Listo, al tiro!' })).toBeFocused();
}

/** How many tracks a grid resolves to in the current viewport. */
const gridColumns = (locator: Locator): Promise<number> =>
  locator.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').filter(Boolean).length);

test('the store directory is a card grid inside the 64rem column', async ({ page }) => {
  await signInBuyer(page);
  await expect(page.locator('.home__store').first()).toBeVisible();

  const { width } = viewport(page);
  const cards = page.locator('.home__store-list');
  expect(await gridColumns(cards)).toBe(width >= 1024 ? 3 : 2);

  const content = await box(page.locator('.home__content'));
  expect(content.width, 'the directory column never exceeds 64rem').toBeLessThanOrEqual(64 * 16 + 1);
  expect(Math.abs(content.x + content.width / 2 - width / 2), 'centred').toBeLessThanOrEqual(2);

  const card = await box(page.locator('.home__store').first());
  expect(card.height, 'the whole card is a target').toBeGreaterThanOrEqual(44);
  await expectNoHorizontalOverflow(page);
});

test('the scanner keeps a contained camera frame with the controls under it', async ({ page }) => {
  await reachScanner(page);
  const size = viewport(page);
  const stage = await box(page.locator('.scanner__stage'));

  // Never stretched to the window: a 44rem viewport, centred, with the controls below it.
  expect(stage.width).toBeLessThanOrEqual(44 * 16 + 1);
  expect(stage.width).toBeLessThan(size.width);
  expect(Math.abs(stage.x + stage.width / 2 - size.width / 2), 'centred').toBeLessThanOrEqual(2);

  const manual = page.locator('.scanner__manual-button');
  await expect(manual).toBeVisible();
  // The demo notice sits in the scanner's header (#398); fold it before asserting that the
  // scanner's own controls fit the first screen.
  await collapseDemoNotice(page);
  await expectAboveTheFold(page, manual);
  const manualBox = await box(manual);
  expect(manualBox.width).toBeGreaterThanOrEqual(44);
  expect(manualBox.height).toBeGreaterThanOrEqual(44);

  // Manual code entry is still one tap away and works in the desktop composition.
  await manual.click();
  await expect(page.getByRole('dialog', { name: 'Escribe el código' })).toBeVisible();
  await page.getByLabel('Número del código de barras').fill(ALPURA);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('dialog', { name: 'Escribe el código' })).toBeHidden();
  await expect(page.locator('.scanner__card')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('the cart pays from a sticky aside on desktop and keeps the dock on tablet', async ({ page }) => {
  await reachCart(page);
  const { width } = viewport(page);
  const split = page.locator('.cart__split');
  const dock = page.locator('.cart__dock');

  expect(await gridColumns(split)).toBe(width >= 1024 ? 2 : 1);
  await expect(page.locator('.cart__total')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Pagar $0.01' })).toHaveCount(1);

  if (width >= 1024) {
    expect(await dock.evaluate((node) => getComputedStyle(node).position)).toBe('sticky');
    const list = await box(page.locator('.cart__lines'));
    const aside = await box(dock);
    expect(aside.x, 'the summary sits to the right of the list').toBeGreaterThan(list.x + list.width);
    await expect(dock.getByRole('button', { name: 'Pagar $0.01' })).toBeVisible();
    await expect(dock.locator('.cart__total')).toBeVisible();
  } else {
    expect(await dock.evaluate((node) => getComputedStyle(node).position)).toBe('fixed');
    await expect(page.getByRole('button', { name: 'Pagar $0.01' })).toBeInViewport();
  }
  await expectNoHorizontalOverflow(page);
});

test('checkout centres the amount and puts the instructions beside it on desktop', async ({ page }) => {
  await reachCheckout(page);
  const { width } = viewport(page);
  const ticket = page.locator('.checkout__content .at-ticket');
  const size = await box(ticket);

  expect(await gridColumns(ticket)).toBe(width >= 1024 ? 2 : 1);
  expect(Math.abs(size.x + size.width / 2 - width / 2), 'centred').toBeLessThanOrEqual(2);
  expect(size.width, 'the payment column stays calm').toBeLessThanOrEqual(48 * 16 + 1);

  if (width >= 1024) {
    const parts = ticket.locator('.at-ticket__part');
    await expect(parts).toHaveCount(2);
    const amount = await box(parts.nth(0));
    const instructions = await box(parts.nth(1));
    expect(instructions.x, 'instructions beside the amount').toBeGreaterThanOrEqual(
      amount.x + amount.width - 1,
    );
  }

  // The status while the bank answers keeps the same centred composition.
  await page.getByLabel('Tu número celular').fill(PHONE);
  await page.getByRole('button', { name: 'Pagar $0.01 con CoDi' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' })).toBeFocused();
  await expect(page.getByText('Esperando tu pago')).toBeVisible();
  await expect(page.getByRole('timer')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('the receipt bezel and its QR stay centred at about 28rem', async ({ page }) => {
  await reachReceipt(page);
  const size = viewport(page);
  await expect(page.getByRole('img', { name: /Código QR de tu comprobante/ })).toBeVisible();

  const card = await box(page.locator('.exit-pass__card'));
  const qr = await box(page.locator('.exit-pass__qr-slot'));
  expect(card.width, 'the bezel never stretches').toBeLessThanOrEqual(28 * 16);
  expect(qr.width, 'the QR keeps its readable size').toBeLessThanOrEqual(16.5 * 16 + 1);
  expect(Math.abs(card.x + card.width / 2 - size.width / 2), 'bezel centred').toBeLessThanOrEqual(2);
  expect(Math.abs(qr.x + qr.width / 2 - size.width / 2), 'QR centred').toBeLessThanOrEqual(2);
  await expectNoHorizontalOverflow(page);
});

test('the shopper screens fit 768–1440 px without sideways scroll', async ({ page }) => {
  test.setTimeout(120_000);
  const fit = async (width: number): Promise<void> => {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    await expectNoHorizontalOverflow(page);
  };

  await signInBuyer(page);
  await expect(page.locator('.home__store').first()).toBeVisible();
  for (const width of WIDTHS) await fit(width);

  await enterStore(page, 'demo');
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea tus productos' })).toBeFocused();
  for (const width of WIDTHS) await fit(width);

  await scanByTyping(page, ALPURA);
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
  for (const width of WIDTHS) await fit(width);

  await page.getByRole('button', { name: 'Pagar $0.01' }).click();
  await expect(page).toHaveURL(/\/pagar$/);
  for (const width of WIDTHS) await fit(width);

  await page.getByLabel('Tu número celular').fill(PHONE);
  await page.getByRole('button', { name: 'Pagar $0.01 con CoDi' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' })).toBeFocused();
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page).toHaveURL(/\/comprobante$/, { timeout: 5_000 });
  await expect(page.getByRole('img', { name: /Código QR de tu comprobante/ })).toBeVisible();
  for (const width of WIDTHS) await fit(width);
});
