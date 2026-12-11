import { expect, test, type Page } from '@playwright/test';
import { encode } from 'uqr';
import { signInBuyer, signInReviewer, signInSeller } from './support/roles';

/**
 * The staff side of the one login (ADR-0020) with the multi-store staff screens (#339). `/staff`
 * no longer shows the PIN form: the account session proves the role and the API resolves the
 * stores the account verifies at. A reviewer may serve several stores and a seller verifies in
 * every store they own; both use the same screen.
 *
 * The legacy store-code + PIN flow is a deprecated fallback for a counter device with no
 * account, and the router guard now sends every visitor to `/entrar` before `/staff` can mount,
 * so that form is not reachable from the app anymore (its API route and token are still covered
 * by the API integration tests).
 */

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The heading `/staff` greets a single-store account with. */
const ONE_STORE_HEADING = 'Verificas en Súper Al Tiro Demo';

/** The whole shopper journey up to the receipt, on the demo store (fake payment adapters). */
async function payAndShowReceipt(page: Page): Promise<void> {
  await signInBuyer(page);
  // The store QR opens scan mode directly (#341).
  await page.goto('/s/demo');
  await expect(page).toHaveURL(/\/escanear$/);
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill('7501055901425');
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await page.getByRole('button', { name: 'Pagar $0.01' }).click();
  await page.getByLabel('Tu número celular').fill('5512345678');
  await page.getByRole('button', { name: 'Pagar $0.01 con CoDi' }).click();
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page).toHaveURL(/\/comprobante$/);
  await expect(page.locator('.exit-pass__qr-slot[data-token^="AT1."]')).toBeVisible();
}

/** The signed QR the receipt is showing right now, fresh enough for one verification. */
const shownToken = (page: Page) =>
  page
    .locator('.exit-pass__qr-slot')
    .getAttribute('data-token')
    .then((token) => token ?? '');

/**
 * Replaces the rear camera with a canvas that can show a QR on demand. The staff screen starts
 * scanning normally; the test then paints the receipt's code on the canvas, exactly the frames a
 * real camera would feed the detector.
 */
async function fakeQrCamera(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const width = 640;
    const height = 480;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return;
    const paint = (rows: readonly (readonly number[])[] | null) => {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      if (rows === null) return;
      const size = rows.length;
      const scale = Math.floor((Math.min(width, height) * 0.8) / size);
      const left = Math.round((width - size * scale) / 2);
      const top = Math.round((height - size * scale) / 2);
      context.fillStyle = '#0b1610';
      rows.forEach((row, y) => {
        row.forEach((dark, x) => {
          if (dark) context.fillRect(left + x * scale, top + y * scale, scale, scale);
        });
      });
    };
    paint(null);
    // The staff screen asks for the camera as soon as it mounts; answer with the canvas.
    const stream = canvas.captureStream(10);
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = () => Promise.resolve(stream);
    }
    (window as unknown as { showScanQr?: (rows: readonly (readonly number[])[] | null) => void }).showScanQr =
      paint;
  });
}

/** Paints `token` as a QR on the fake camera of an already-open staff screen. */
async function scanToken(page: Page, token: string): Promise<void> {
  const { data } = encode(token, { ecc: 'M', border: 2 });
  const rows = data.map((row) => row.map((dark) => (dark ? 1 : 0)));
  await page.evaluate((matrix) => {
    (
      window as unknown as { showScanQr?: (rows: readonly (readonly number[])[] | null) => void }
    ).showScanQr?.(matrix);
  }, rows);
}

test('a reviewer signs in with the account and reaches the verification screen', async ({ page }) => {
  await signInReviewer(page);
  await expect(page).toHaveURL(/\/staff$/);

  // The stores come from the account session, never from a PIN or a typed store code.
  await expect(page.getByRole('heading', { level: 1, name: ONE_STORE_HEADING })).toBeFocused();
  await expect(page.getByLabel('PIN', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Código de tienda')).toHaveCount(0);

  await page.getByRole('link', { name: /Verificar comprobante/ }).click();
  await expect(page).toHaveURL(/\/staff\/verificar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el comprobante' })).toBeVisible();
  // The fake camera shows a test pattern: the screen stays scanning and says so.
  await expect(page.getByText('Buscando el QR')).toBeVisible();
});

test('the reviewer session survives a reload and one sign out closes the account too', async ({ page }) => {
  await signInReviewer(page);
  await expect(page.getByRole('heading', { level: 1, name: ONE_STORE_HEADING })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: ONE_STORE_HEADING })).toBeVisible();

  // One login, one sign-out: leaving the staff screens ends the account session (ADR-0020).
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('al-tiro:merchant-session'))).toBeNull();

  // The guard now sends the device to the login with the way back.
  await page.goto('/staff');
  await expect(page).toHaveURL(/\/entrar\?volver=%2Fstaff$/);
});

test('a seller can open and reload the verification screen directly (#388)', async ({ page }) => {
  // The seller lands on the panel, never on /staff, so this tab holds no staff stores yet.
  await signInSeller(page);
  await page.goto('/staff/verificar');
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el comprobante' })).toBeVisible();
  await expect(page.getByText('Buscando el QR')).toBeVisible();
  await expect(page.getByText('Tu sesión terminó')).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el comprobante' })).toBeVisible();

  // A new tab (no session storage) on the same signed-in browser: still the scanner.
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el comprobante' })).toBeVisible();
  await expect(page.getByText('Tu sesión terminó')).toHaveCount(0);
});

test('a buyer cannot open the reviewer screens', async ({ page }) => {
  await signInBuyer(page);
  await page.goto('/staff');
  // The router sends the buyer to their own home instead of a screen their role cannot use.
  await expect(page).toHaveURL(/\/tiendas$/);
  await page.goto('/staff/verificar');
  await expect(page).toHaveURL(/\/tiendas$/);
});

test('a guarded staff screen sends a visitor to the login with the way back', async ({ page }) => {
  await page.goto('/staff/verificar');

  await expect(page).toHaveURL(new RegExp(`/entrar\\?volver=${escapeRegExp('%2Fstaff%2Fverificar')}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
});

/**
 * #339: a seller verifies the exit at its own stores. The sales account has no shopper role, so
 * the purchase happens on a separate device context and the seller scans its signed QR, the way
 * the person at the door does.
 */
test('a seller opens "Verificar salida" and verifies a receipt at the exit', async ({ page, browser }) => {
  test.setTimeout(90_000);

  await signInSeller(page);
  await page.getByRole('button', { name: 'Abrir el menú' }).click();
  const menu = page.getByRole('dialog', { name: 'Menú' });
  await menu.getByRole('link', { name: /Verificar salida/ }).click();
  await expect(page).toHaveURL(/\/staff$/);
  // The demo seller may own one store or several depending on what other journeys registered
  // on the shared fake API, so the header is read tolerantly: both forms are valid (#339).
  await expect(page.getByRole('heading', { level: 1, name: /^Verificas en / })).toBeVisible();

  // Screenshot artifact: the multi-store staff home (dismiss the demo notice so it does not
  // cover the header; the chip stays and is part of the real screen).
  const demoDismiss = page.getByRole('button', { name: 'Ocultar el aviso' });
  if (await demoDismiss.isVisible()) await demoDismiss.click();
  await page.screenshot({ path: 'docs/screenshots/staff-seller-home.png', fullPage: true });

  // The seller's account session is the staff credential, and the screen never asks for a store
  // code: the receipt itself says which store it belongs to.
  await page.getByRole('link', { name: /Verificar comprobante/ }).click();
  await expect(page).toHaveURL(/\/staff\/verificar$/);

  // The page camera is not available in this project (no fake capture device), so install the
  // scripted QR camera before the screen boots its scanner (#339).
  await fakeQrCamera(page);
  await page.goto('/staff/verificar');
  await expect(page.getByText('Buscando el QR')).toBeVisible();

  // A shopper pays on another phone while the seller's camera is warming up.
  const shopper = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const shopperPage = await shopper.newPage();
  await payAndShowReceipt(shopperPage);
  const token = await shownToken(shopperPage);
  await shopper.close();
  expect(token).toMatch(/^AT1\./);

  // The seller scans the fresh code: a valid, paid receipt of a store the seller owns.
  await scanToken(page, token);
  await expect(page.getByRole('heading', { level: 2, name: /Revisión rápida|Puede pasar/ })).toBeVisible({
    timeout: 20_000,
  });
  // The verdict names the store, so the door knows whose pass it is (scoped to the facts list:
  // the selector also carries the store name when the account has several).
  await expect(page.locator('.staff-verify__facts').getByText('Súper Al Tiro Demo').first()).toBeVisible();

  // When the risk policy asks for the count, recording it works for a multi-store seller because
  // the receipt scopes its own store (the required-report path is covered deterministically in
  // apps/api/test/integration/staff-seller.test.ts). Either way the pass screen is the result.
  const quickCheck = page.getByRole('button', { name: 'Todo coincide' });
  if (await quickCheck.isVisible()) await quickCheck.click();
  await expect(page.getByRole('heading', { level: 2, name: /Puede pasar/ })).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/staff-verdict.png', fullPage: true });
});
