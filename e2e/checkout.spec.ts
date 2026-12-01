import { expect, test, type Page } from '@playwright/test';

const ALPURA = '7501055901425'; // $28.50
const PHONE = '5512345678';

/** Door QR → scan one product → cart → pay screen. */
async function reachCheckout(page: Page) {
  await page.goto('/s/demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(ALPURA);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await page.getByRole('button', { name: 'Pagar $28.50' }).click();
  await expect(page).toHaveURL(/\/pagar$/);
  await expect(page.getByLabel('Tu número celular')).toBeVisible();
}

async function sendRequest(page: Page) {
  await page.getByLabel('Tu número celular').fill(PHONE);
  await page.getByRole('button', { name: 'Pagar $28.50 con CoDi' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' })).toBeFocused();
}

test('pay with CoDi: guided wait, live confirmation, then the receipt', async ({ page }) => {
  await reachCheckout(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Paga con CoDi' })).toBeVisible();
  await sendRequest(page);
  await expect(page.getByText('Esperando tu pago')).toBeVisible();
  await expect(page.getByRole('timer')).toContainText('El cobro vence en');
  await expect(page.getByText('Es de Súper Al Tiro Demo por $28.50.')).toBeVisible();

  // Nothing opens the receipt while the bank has not answered.
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(/\/pagar$/);

  // Demo mode (simulated provider): answer for the bank. The confirmation arrives over SSE.
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '¡Listo, pagado!' })).toBeVisible();
  await expect(page).toHaveURL(/\/comprobante$/, { timeout: 5_000 });
});

test('a reload while the bank app is open resumes the wait', async ({ page }) => {
  await reachCheckout(page);
  await sendRequest(page);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' })).toBeVisible();
});

test('an expired request says nothing was charged and can be sent again', async ({ page }) => {
  await reachCheckout(page);
  await sendRequest(page);
  await page.getByRole('button', { name: 'Dejar vencer' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'El cobro venció' })).toBeFocused();
  await expect(page.getByText('No se te cobró nada.')).toBeVisible();
  await page.getByRole('button', { name: 'Enviar cobro de nuevo' }).click();
  // The phone was remembered on this device.
  await expect(page.getByLabel('Tu número celular')).toHaveValue(PHONE);
});

test('the help sheet explains what to do if the request does not arrive', async ({ page }) => {
  await reachCheckout(page);
  await sendRequest(page);
  await page.getByRole('button', { name: '¿No te llegó el cobro?' }).click();
  const sheet = page.getByRole('dialog', { name: '¿No te llegó el cobro?' });
  await expect(sheet.getByRole('listitem')).toHaveCount(3);
  await sheet.getByRole('button', { name: 'Entendido' }).click();
  await expect(sheet).toBeHidden();
});

test('the payment screen fits the phone width (no sideways scroll)', async ({ page }) => {
  await reachCheckout(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
