import { expect, test, type Page } from '@playwright/test';
import { enterStore } from './support/roles';

const ALPURA = '7501055901425'; // $28.50
const PHONE = '5512345678';

/** Door QR → scan one product → cart → pay screen. */
async function reachCheckout(page: Page) {
  await enterStore(page, 'demo');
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
  // The CoDi request asks the bank for the demo-discounted amount, not the shelf total (#330).
  await expect(page.getByText('Es de Súper Al Tiro Demo por $0.01.')).toBeVisible();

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
  await page.getByRole('button', { name: 'Solicitar el cobro de nuevo' }).click();
  // The phone was remembered on this device.
  await expect(page.getByLabel('Tu número celular')).toHaveValue(PHONE);
});

test('the help sheet explains what to do if the request does not arrive', async ({ page }) => {
  await reachCheckout(page);
  await sendRequest(page);
  await page.getByRole('button', { name: '¿No te llegó el cobro?' }).click();
  const sheet = page.getByRole('dialog', { name: '¿No te llegó el cobro?' });
  await expect(sheet.getByRole('listitem')).toHaveCount(3);
  await sheet.getByRole('button', { name: 'Cerrar la ayuda' }).click();
  await expect(sheet).toBeHidden();
});

test('the payment screen fits the phone width (no sideways scroll)', async ({ page }) => {
  await reachCheckout(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('a provider outage is the charge failing, not a wrong phone number', async ({ page }) => {
  await reachCheckout(page);

  // The CoDi provider refuses the request: a 503, exactly what the API returns when it is down.
  let attempts = 0;
  await page.route('**/v1/sessions/*/checkout', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    attempts += 1;
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      headers: { 'x-request-id': 'e2e-request-1' },
      body: JSON.stringify({
        error: {
          code: 'payment-provider-unavailable',
          message: 'down',
          requestId: 'e2e-request-1',
        },
      }),
    });
  });

  await page.getByLabel('Tu número celular').fill(PHONE);
  await page.getByRole('button', { name: 'Pagar $28.50 con CoDi' }).click();

  const panel = page.locator('at-error-state');
  await expect(
    panel.getByRole('heading', { level: 2, name: 'El servicio de cobros no responde' }),
  ).toBeVisible();
  // The number was fine: the field says nothing and is not marked invalid.
  await expect(page.locator('#checkout-phone-error')).toHaveText('');
  await expect(page.getByLabel('Tu número celular')).not.toHaveAttribute('aria-invalid', 'true');
  // The state is actionable and reportable, not a generic system error.
  await expect(panel.getByText(/Código de referencia: ALT-/)).toBeVisible();
  // The server's handle for the request travels from the API to the report (#171).
  await expect(panel.getByText('Solicitud: e2e-request-1')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Copiar detalles' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Volver al carrito' })).toHaveAttribute('href', '/carrito');

  // Sending again while the provider is still down repeats the same, specific explanation.
  await panel.getByRole('button', { name: 'Intentar de nuevo' }).click();
  await expect.poll(() => attempts).toBe(2);
  await expect(
    panel.getByRole('heading', { level: 2, name: 'El servicio de cobros no responde' }),
  ).toBeVisible();
});
