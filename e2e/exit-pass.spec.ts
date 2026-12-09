import { expect, test, type Page } from '@playwright/test';
import { enterStore, signInReviewerApi } from './support/roles';

const API = 'http://localhost:3000';

/** The whole shopper journey up to the receipt: door QR → scan → cart → pay → bank approves. */
async function payAndReachReceipt(page: Page) {
  await enterStore(page, 'demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill('7501055901425');
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await page.getByRole('button', { name: 'Pagar $28.50' }).click();
  await page.getByLabel('Tu número celular').fill('5512345678');
  await page.getByRole('button', { name: 'Pagar $28.50 con CoDi' }).click();
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page).toHaveURL(/\/comprobante$/);
}

const shownToken = (page: Page) =>
  page
    .locator('.exit-pass__qr-slot')
    .getAttribute('data-token')
    .then((token) => token ?? '');

test('the receipt shows a live, signed QR that staff verify once', async ({ page, request }) => {
  await payAndReachReceipt(page);
  await expect(page.getByRole('heading', { level: 1, name: '¡Listo, al tiro!' })).toBeFocused();
  await expect(
    page.getByRole('img', { name: 'Código QR de tu comprobante de compra por $28.50' }),
  ).toBeVisible();
  await expect(page.getByText('En vivo')).toBeVisible();
  await expect(page).toHaveTitle('Comprobante de compra · Al Tiro');

  // The clock moves: a screenshot would not.
  const clock = page.locator('.exit-pass__clock');
  const before = await clock.textContent();
  await expect(clock).not.toHaveText(before ?? '', { timeout: 3_000 });

  // Staff scan the code on screen: valid the first time, already used the second. The reviewer's
  // account session is the only staff credential (ADR-0020).
  const token = await shownToken(page);
  expect(token).toMatch(/^AT1\./);
  const staff = { authorization: `Bearer ${await signInReviewerApi(request)}` };
  // Each call is a distinct physical scan, so each carries its own idempotency key (#298).
  const verify = (scanId: string) =>
    request.post(`${API}/v1/staff/receipts/verify`, {
      headers: staff,
      data: { qrToken: token, scanId },
    });
  expect(await (await verify('e2e-scan-1')).json()).toMatchObject({
    verdict: 'valid',
    receipt: { totalCentavos: 2_850 },
  });
  expect(await (await verify('e2e-scan-2')).json()).toMatchObject({ verdict: 'already-verified' });
});

test('the QR is replaced by a new signed code every 15 seconds', async ({ page }) => {
  test.setTimeout(45_000);
  await payAndReachReceipt(page);
  const first = await shownToken(page);
  await expect.poll(() => shownToken(page), { timeout: 20_000 }).not.toBe(first);
});

test('the receipt never appears before the payment is confirmed', async ({ page }) => {
  await enterStore(page, 'demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await page.goto('/comprobante');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Tu comprobante aparece al pagar' }),
  ).toBeVisible();
  await expect(page.locator('.exit-pass__qr')).toHaveCount(0);
});
