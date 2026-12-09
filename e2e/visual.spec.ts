import { expect, test, type Page } from '@playwright/test';
import { enterStore, signInBuyer } from './support/roles';

/**
 * Visual baseline for the shopper screens at the reference viewport (360×780, `mobile-360` project).
 * The screenshots are CI artifacts to review a UI change, not pixel-diff snapshots: they carry no
 * thresholds and are never compared. Each screen is captured in light and dark mode after its
 * stable state is reached (heading, URL, rendered content), so the files are deterministic.
 */

const ARTIFACTS = 'test-results/visual';
const ALPURA = '7501055901425'; // $28.50
const SANTA_CLARA = '7501295600157'; // $31.00
const PHONE = '5512345678';
const THEMES = ['light', 'dark'] as const;

async function shoot(page: Page, name: string) {
  await page.screenshot({ path: `${ARTIFACTS}/${name}.png` });
}

/** The scanner's typed-code sheet, as in e2e/cart.spec.ts. */
async function scanByTyping(page: Page, code: string) {
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('dialog', { name: 'Escribe el código' })).toBeHidden();
}

for (const theme of THEMES) {
  test(`shopper screens at 360×780 (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });

    // 0. Landing page: the door QR and the demonstration stores, as the signed-in buyer sees it.
    await signInBuyer(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' })).toBeVisible();
    await expect(page.locator('.home__store').first()).toBeVisible();
    await shoot(page, `home-${theme}`);

    // 1. Store entry, first visit: the door QR explains the flow before asking for the camera.
    await enterStore(page, 'demo');
    await expect(page.getByRole('heading', { level: 1, name: 'Compra sin hacer fila' })).toBeFocused();
    await expect(page.getByText('Súper Al Tiro Demo')).toBeVisible();
    await shoot(page, `store-entry-${theme}`);

    // 2. Cart with two products.
    await page.getByRole('button', { name: 'Empezar a escanear' }).click();
    await expect(page).toHaveURL(/\/escanear$/);
    await scanByTyping(page, ALPURA);
    await scanByTyping(page, SANTA_CLARA);
    await page.getByRole('link', { name: 'Ver carrito' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Pagar $59.50' })).toBeInViewport();
    await shoot(page, `cart-${theme}`);

    // 3. Checkout, with the CoDi request ready to send.
    await page.getByRole('button', { name: 'Pagar $59.50' }).click();
    await expect(page).toHaveURL(/\/pagar$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Paga con CoDi' })).toBeVisible();
    await expect(page.getByLabel('Tu número celular')).toBeVisible();
    await shoot(page, `checkout-${theme}`);

    // 4. Exit pass: the fake bank approves, and the signed receipt is on screen.
    await page.getByLabel('Tu número celular').fill(PHONE);
    await page.getByRole('button', { name: 'Pagar $59.50 con CoDi' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' })).toBeFocused();
    await page.getByRole('button', { name: 'Aprobar pago' }).click();
    await expect(page).toHaveURL(/\/comprobante$/, { timeout: 5_000 });
    await expect(page.getByRole('heading', { level: 1, name: '¡Listo, al tiro!' })).toBeFocused();
    await expect(page.getByRole('img', { name: /Código QR de tu comprobante/ })).toBeVisible();
    await expect(page.getByText('En vivo')).toBeVisible();
    await expect(page.locator('.exit-pass__qr-slot')).toHaveAttribute('data-token', /^AT1\./);
    await shoot(page, `exit-pass-${theme}`);

    // 5. A paid visit (#292): the cart says the purchase is paid, and scanning again offers the
    // receipt instead of wiping the visit. Both are states the shopper sees after paying.
    await page.goBack();
    await expect(page).toHaveURL(/\/carrito$/);
    await expect(page.getByText('Esta compra ya está pagada')).toBeVisible();
    await shoot(page, `cart-paid-${theme}`);

    await page
      .getByRole('navigation', { name: 'Tu carrito' })
      .getByRole('link', { name: 'Seguir escaneando' })
      .click();
    await scanByTyping(page, ALPURA);
    await expect(page.getByRole('dialog', { name: 'Esta compra ya está pagada' })).toBeVisible();
    await shoot(page, `scanner-paid-${theme}`);
  });
}
