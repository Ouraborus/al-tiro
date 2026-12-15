import { expect, test } from '@playwright/test';
import { box, expectNoHorizontalOverflow } from './support/layout';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';
import { enterStore, signInBuyer, signOut } from './support/roles';

const merchantEmail = (tag: string): string => `alta-${tag}-${uniqueSuffix()}@ejemplo.mx`;
const storeName = (tag: string): string => `Abarrotes E2E ${tag} ${uniqueSuffix()}`;

test('a merchant signs up, registers a store and gets an entry QR that works for a shopper', async ({
  page,
}) => {
  await signUpMerchant(page, merchantEmail('qr'));
  const code = await createStore(page, storeName('qr'));

  await expect(page.locator('.onboarding__qr')).toBeVisible();
  await expect(page.getByText(code)).toBeVisible();
  await expect(page.getByText(/modo simulado/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Conectar mis cobros con pey' })).toBeVisible();

  // The QR is for shoppers: one role per account (ADR-0020), so the seller signs out and the
  // demonstration buyer walks in with the code the store just got.
  await signOut(page);
  await signInBuyer(page);

  // #341: the buyer's home lists every non-suspended store, including a merchant-registered one,
  // and its row links to the store QR the shopper would have scanned.
  const storeLink = page.getByRole('link', { name: /Abarrotes E2E qr/ });
  await expect(storeLink).toHaveAttribute('href', `/s/${code}`);
  await expect(storeLink).toContainText('Demostración');

  // Scanning that store's QR goes straight into scan mode, no intermediate screen.
  await page.goto(`/s/${code}`);
  await expect(page).toHaveURL(/\/escanear$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea tus productos' })).toBeFocused();
});

test('the store form links to the optional MCP page without changing the flow', async ({ page }) => {
  await signUpMerchant(page, merchantEmail('mcp'));

  const link = page.getByRole('link', { name: 'Conoce el servidor MCP' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', '/mcp');
  await expect(page.locator('.onboarding__mcp-text')).toContainText('¿Usas un asistente de IA?');

  // The notice is outside the form and after the primary action: it is an optional pointer,
  // never a field, a step or part of the submit flow.
  await expect(
    page.locator('.onboarding__form').getByRole('link', { name: 'Conoce el servidor MCP' }),
  ).toHaveCount(0);
  const afterSubmit = await page.evaluate(() => {
    const submit = document.querySelector('.onboarding__form .at-button--primary');
    const notice = document.querySelector('.onboarding__mcp-link');
    return Boolean(
      submit && notice && submit.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  expect(afterSubmit, 'notice after the submit button').toBe(true);
  expect((await box(link)).height, 'MCP link touch target').toBeGreaterThanOrEqual(44);

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.screenshot({
    path: 'docs/screenshots/merchant-onboarding-mcp.png',
    fullPage: true,
    scale: 'css',
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({
    path: 'docs/screenshots/merchant-onboarding-mcp-dark.png',
    fullPage: true,
    scale: 'css',
  });
  await page.emulateMedia({ colorScheme: 'light' });

  // The quiet line survives 200 % text without widening the page and keeps its target size.
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  await expect(link).toBeVisible();
  expect((await box(link)).height, 'MCP link touch target at 200 % text').toBeGreaterThanOrEqual(44);
  await expectNoHorizontalOverflow(page);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
  });

  // Keyboard reachable, and it opens the public MCP page without a session.
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/mcp$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Asistente MCP para tu tienda' })).toBeVisible();
});

test('step 1 links to connecting the pey account', async ({ page }) => {
  await signUpMerchant(page, merchantEmail('link'));
  await createStore(page, storeName('link'));

  const connect = page.getByRole('link', { name: 'Conectar mis cobros con pey' });
  await expect(connect).toHaveAttribute('href', /^\/alta\/pagos\/[\w-]+$/);
  await connect.click();

  await expect(page).toHaveURL(/\/alta\/pagos\/[\w-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Conecta tu cuenta de pey' })).toBeVisible();
  await expect(page.getByText('Pega esta URL en pey')).toBeVisible();
  await expect(page.locator('.merchant-payments__url')).toContainText('/v1/webhooks/payments');
});

test("the store entry does not offer a buyer another role's screen", async ({ page }) => {
  await enterStore(page, 'demo');

  // One account, one role (ADR-0020): the shopper UI must not render a seller CTA that the guard
  // would bounce. The buyer's way in is the scanner and the app menu, nothing else.
  await expect(page.getByRole('link', { name: 'Da de alta tu tienda en Al Tiro' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea tus productos' })).toBeVisible();
});

test('the account screen has no Google UI when the build has no client id', async ({ page }) => {
  // The E2E build runs without VITE_GOOGLE_CLIENT_ID (ADR-0012): the screen is exactly the
  // password form, so the whole existing merchant journey above still works unchanged.
  await page.goto('/alta');
  await expect(page).toHaveURL(/\/entrar\?volver=%2Falta$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Google/ })).toHaveCount(0);
  await expect(page.getByText('o usa tu correo y contraseña')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Todavía no tengo cuenta' })).toBeVisible();
});

test('a merchant signs out and back in with the account created on the device', async ({ page }) => {
  const email = merchantEmail('signin');
  await signUpMerchant(page, email);
  await createStore(page, storeName('signin'));

  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill('otra frase larga');
  await page.getByRole('button', { name: 'Entrar' }).click();
  // The shared error state says what happened; the title and body are separate nodes now.
  const wrong = page.getByRole('alert').filter({ hasText: 'Correo o contraseña no coinciden' });
  await expect(wrong).toBeVisible();
  await expect(wrong).toContainText('Revísalos y vuelve a intentar');
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeEnabled();

  await page.getByLabel('Contraseña', { exact: true }).fill('frijoles con pan');
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page).toHaveURL(/\/alta$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();
});

test('a merchant session survives a reload', async ({ page }) => {
  await signUpMerchant(page, merchantEmail('reload'));
  await createStore(page, storeName('reload'));

  await page.reload();

  await expect(page.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();
});

test('the merchant credential is an HttpOnly cookie, never anything the page can read', async ({ page }) => {
  await signUpMerchant(page, merchantEmail('cookie'));
  await createStore(page, storeName('cookie'));

  // ADR-0011: the session lives in `Set-Cookie: al_tiro_merchant=…; HttpOnly`, so JavaScript
  // cannot read it. `document.cookie` stays empty and localStorage only holds a display hint.
  expect(await page.evaluate(() => document.cookie)).toBe('');
  const stored = await page.evaluate(() => localStorage.getItem('al-tiro:merchant-session'));
  expect(stored).not.toBeNull();
  expect(stored).not.toMatch(/token|bearer/i);
  const hint = JSON.parse(stored as string) as Record<string, unknown>;
  expect(Object.keys(hint).sort()).toEqual(['expiresAt', 'merchant']);
  expect((hint['merchant'] as Record<string, unknown>)['role']).toBe('seller');

  // A reload proves the cookie authenticates on its own: the app does not send the merchant
  // back to the account screen, even though it holds no credential.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();

  // Signing out revokes the server session and clears the local hint. A protected screen then
  // sends the visitor to the one login with the way back (ADR-0020).
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  expect(await page.evaluate(() => localStorage.getItem('al-tiro:merchant-session'))).toBeNull();

  await page.goto('/panel');
  await expect(page).toHaveURL(/\/entrar\?volver=%2Fpanel$/);
});
