import { expect, test } from '@playwright/test';
import { signInBuyer } from './support/roles';

/**
 * The shared error system (ADR-0015). A bug is simulated by dispatching the same `error` event the
 * browser fires for an uncaught exception, so the test proves the shell's last-resort boundary
 * without provoking a real crash that would poison the rest of the suite.
 */
test('a bug replaces the app with a last-resort screen that says what to do', async ({ page }) => {
  await signInBuyer(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' })).toBeVisible();

  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('e2e crash'), message: 'e2e crash' }));
  });

  const heading = page.getByRole('heading', { level: 1, name: 'Algo se rompió' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page).toHaveTitle('Algo se rompió · Al Tiro');
  await expect(page.locator('at-error-state')).toHaveAttribute('role', 'alert');

  // One recovery in place, a full page load home (the shell may be broken), and what to report.
  await expect(page.getByRole('button', { name: 'Intentar de nuevo' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ir al inicio' })).toHaveAttribute('href', '/tiendas');
  await expect(page.locator('at-error-state')).toHaveAttribute('data-error-state', /^ALT-/);
  await expect(page.getByText(/Código de referencia: ALT-[0-9A-HJKMNP-TV-Z]{5}/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copiar detalles' })).toBeVisible();
});

test('the last-resort screen fits the 360 px reference phone with no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await signInBuyer(page);
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('e2e crash') }));
  });
  const heading = page.getByRole('heading', { level: 1, name: 'Algo se rompió' });
  await expect(heading).toBeVisible();
  const box = await heading.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(360);
  // Nothing scrolls sideways: the message is written for the reference phone width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
