import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';
import { signUpBuyer } from './support/roles';

/**
 * The API sends a Content-Security-Policy (and HSTS, Referrer-Policy, Permissions-Policy, COOP)
 * on every response (#179). The default E2E projects serve the PWA through `vite preview`, which
 * has no policy; this project serves the built PWA **from the API** — the single-origin production
 * layout from `render.yaml` — so these journeys are checked against the real policy.
 */

interface CspViolation {
  readonly directive: string;
  readonly blockedURI: string;
  readonly sample: string;
}

/** Records `securitypolicyviolation` events and console errors from the first page script on. */
async function watchCsp(context: BrowserContext, page: Page): Promise<{ errors: string[] }> {
  await context.addInitScript(() => {
    const violations: CspViolation[] = [];
    (window as unknown as { __cspViolations: CspViolation[] }).__cspViolations = violations;
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push({
        directive: event.violatedDirective,
        blockedURI: event.blockedURI,
        sample: event.sample,
      });
    });
  });
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return { errors };
}

const violations = (page: Page): Promise<CspViolation[]> =>
  page.evaluate(() => (window as unknown as { __cspViolations: CspViolation[] }).__cspViolations);

const cspErrors = (errors: readonly string[]): string[] =>
  errors.filter((text) =>
    /content security policy|refused to (load|execute|apply|frame|compile|evaluate)/i.test(text),
  );

const directive = (csp: string, name: string): string =>
  csp.split('; ').find((part) => part.startsWith(`${name} `)) ?? '';

test('the shopper journey runs end to end under the CSP with zero violations', async ({ page, context }) => {
  test.setTimeout(90_000);
  const { errors } = await watchCsp(context, page);

  // This origin serves the PWA from the API with `ADAPTERS=fake` but without `SEED_DEMO_SALES`,
  // so the demonstration accounts do not exist here: the shopper signs a fresh buyer up through
  // the one login, the only way to get a buyer account on this origin (ADR-0020).
  await signUpBuyer(page, `csp-buyer-${uniqueSuffix()}@ejemplo.mx`);

  const document = await page.goto('/');
  expect(document?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' })).toBeVisible();

  // This Chromium has no native BarcodeDetector, so the scanner uses its ZXing WebAssembly
  // fallback: the policy must allow compiling WebAssembly ('wasm-unsafe-eval', never
  // 'unsafe-eval') or the camera would silently stop working on those phones.
  expect(
    await page.evaluate(async () => {
      try {
        await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
        return 'compiled';
      } catch (error) {
        return String(error);
      }
    }),
  ).toBe('compiled');

  // Door QR -> camera scan (the fake camera films a real EAN-13) -> cart -> pay -> receipt.
  await page.goto('/s/demo');
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await expect(page.locator('.scanner__card')).toContainText('Leche deslactosada alpura 1 L', {
    timeout: 20_000,
  });
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await page.getByRole('button', { name: 'Pagar $28.50' }).click();
  await page.getByLabel('Tu número celular').fill('5512345678');
  await page.getByRole('button', { name: 'Pagar $28.50 con CoDi' }).click();
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await expect(page).toHaveURL(/\/comprobante$/, { timeout: 10_000 });
  await expect(page.getByRole('heading', { level: 1, name: '¡Listo, al tiro!' })).toBeVisible();

  expect(await violations(page)).toEqual([]);
  expect(cspErrors(errors)).toEqual([]);
  expect(errors.filter((text) => text.startsWith('pageerror:'))).toEqual([]);
});

/**
 * The entry stylesheet is inlined into `index.html` at build time so the first screen paints
 * without an extra stylesheet round trip (#263). It runs under the existing `style-src` policy
 * (ADR-0018) with no style nonce, so Google's fallback inline styles keep working too.
 */
test('the inlined entry stylesheet applies under the CSP without a blocking stylesheet request (#263)', async ({
  page,
  context,
}) => {
  const { errors } = await watchCsp(context, page);
  const entryCssRequests: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'stylesheet' && /\/assets\/main-/.test(request.url())) {
      entryCssRequests.push(request.url());
    }
  });

  const response = await page.goto('/');
  const html = await response?.text();
  expect(html).toContain('<style>');
  expect(html).not.toMatch(/<link\b[^>]*\brel="stylesheet"/);
  // The first screen for a visitor is the one login (the shopper screens need the account).
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  // Verify the inlined tokens and base styles actually applied (not unstyled).
  const styled = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    const heading = document.querySelector('h1');
    if (!heading) throw new Error('the first screen rendered without an h1');
    const h1 = getComputedStyle(heading);
    return {
      canvasToken: root.getPropertyValue('--color-canvas').trim(),
      backgroundColor: root.backgroundColor,
      marginTop: body.marginTop,
      h1FontSize: Number.parseFloat(h1.fontSize),
    };
  });
  expect(styled.canvasToken).not.toBe('');
  expect(styled.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(styled.marginTop).toBe('0px');
  expect(styled.h1FontSize).toBeGreaterThan(20);
  expect(entryCssRequests).toEqual([]);
  expect(await violations(page)).toEqual([]);
  expect(cspErrors(errors)).toEqual([]);
});

/**
 * Google Identity Services renders its button as an iframe plus an HTML fallback, and the
 * fallback is what Safari shows when the cross-site iframe cannot render. That fallback is
 * styled by an inline `<style>` and inline style attributes, so blocking them leaves a 350 px
 * logo followed by the label twice (#274, ADR-0018). The policy must allow those styles while
 * keeping inline scripts forbidden.
 */
test("the policy allows the inline styles Google's fallback button needs (#274)", async ({
  page,
  context,
}) => {
  const { errors } = await watchCsp(context, page);
  await page.goto('/alta/acceso');
  // `/alta/acceso` is the legacy alias of the one login (ADR-0020).
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  const applied = await page.evaluate(() => {
    const sheet = document.createElement('style');
    sheet.textContent = '.csp-probe { block-size: 44px; }';
    document.head.append(sheet);

    const probe = document.createElement('div');
    probe.className = 'csp-probe';
    probe.setAttribute('style', 'inline-size: 123px');
    document.body.append(probe);

    const style = getComputedStyle(probe);
    return { blockSize: style.blockSize, inlineSize: style.inlineSize };
  });

  expect(applied).toEqual({ blockSize: '44px', inlineSize: '123px' });
  expect(await violations(page)).toEqual([]);
  expect(cspErrors(errors)).toEqual([]);
});

/**
 * Once Google's iframe loads, Chrome paints an opaque white canvas behind it when the page is
 * dark and the embedded light-scheme document is not matched (#276). The slot pins the iframe
 * element to light so its transparent padding shows the page. The E2E build has no Google client
 * id, so this mounts the same slot/iframe contract the provider receives.
 */
test('the Google button iframe is pinned to the light color scheme (#276)', async ({ page }) => {
  await page.goto('/alta/acceso');
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  const scheme = await page.evaluate(() => {
    const slot = document.createElement('div');
    slot.className = 'merchant-auth__google-slot';
    const frame = document.createElement('iframe');
    slot.append(frame);
    document.body.append(slot);
    return getComputedStyle(frame).colorScheme;
  });

  expect(scheme).toBe('light');
});

test('the merchant and login journeys run under the CSP with zero violations', async ({ page, context }) => {
  test.setTimeout(60_000);
  const { errors } = await watchCsp(context, page);

  // The one login under the real policy: it is what every role sees first (ADR-0020).
  await page.goto('/entrar');
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  // Merchant: sign up, create a store and see its entry QR (the onboarding flow).
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `csp-${suffix}@example.com`);
  await createStore(page, `Tienda CSP ${suffix}`);

  // The reviewer screens are not reachable from this origin: their account can only be
  // provisioned by the operator and this webServer does not seed the demonstration accounts
  // (SEED_DEMO_SALES is off for it). The shopper journey above already proves the QR/ZXing
  // WebAssembly path under the policy, which is the staff verification screen's risk too.
  // A signed-in seller opening the reviewer screen is sent to their own home, and a visitor is
  // sent to the one login: the guard, under the real policy.
  await page.goto('/staff');
  await expect(page).toHaveURL(/\/alta$/);
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await page.goto('/staff');
  await expect(page).toHaveURL(/\/entrar\?motivo=sesion&volver=%2Fstaff$/);

  expect(await violations(page)).toEqual([]);
  expect(cspErrors(errors)).toEqual([]);
  expect(errors.filter((text) => text.startsWith('pageerror:'))).toEqual([]);
});

test('every kind of response on the production origin carries the security headers', async ({ request }) => {
  // Document, explicit shell file, SPA fallback, health and API JSON — all served by the API.
  for (const path of [
    '/',
    '/index.html',
    '/carrito',
    '/health',
    '/v1/sessions/none/cart',
    '/icons/favicon.svg',
  ]) {
    const response = await request.get(path);
    const headers = response.headers();
    const csp = headers['content-security-policy'] ?? '';
    expect(csp, path).toContain("default-src 'self'");
    expect(csp, path).toContain("frame-ancestors 'none'");
    expect(csp, path).toContain("base-uri 'none'");
    expect(csp, path).toContain("form-action 'self'");
    expect(csp, path).toContain("img-src 'self' data:");
    expect(csp, path).toContain('https://accounts.google.com');
    // Inline styles, not inline scripts: Google's fallback button needs them (#274, ADR-0018).
    expect(directive(csp, 'style-src'), path).toContain("'unsafe-inline'");
    expect(directive(csp, 'script-src'), path).not.toContain("'unsafe-inline'");
    expect(csp, path).not.toContain("'unsafe-eval'");
    expect(headers['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy'], path).toBe('camera=(self), geolocation=(), microphone=()');
    expect(headers['cross-origin-opener-policy'], path).toBe('same-origin-allow-popups');
    expect(headers['x-content-type-options'], path).toBe('nosniff');
    // Local E2E runs over plain HTTP: HSTS is only sent when the request arrived over HTTPS
    // (proven by the unit test with `x-forwarded-proto`).
    expect(headers['strict-transport-security'], path).toBeUndefined();
  }
});
