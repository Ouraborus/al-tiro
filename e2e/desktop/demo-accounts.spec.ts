import { expect, test, type Locator } from '@playwright/test';
import { box, expectNoHorizontalOverflow } from '../support/layout';

/**
 * The demo accounts from 48rem up (#383, #399): expanded by default, never covering the login
 * card at any promised width, and a tap still fills the login. The spec loops the real widths
 * instead of trusting one project viewport, because the card moves from the page flow (tablet)
 * to the window's top end (desktop) at 64rem.
 */

/** Every width the responsive foundation promises, with a realistic height for each. */
const SIZES = [
  { width: 834, height: 1194 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The two boxes share at least one pixel. */
const intersects = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The element's used positioning scheme. */
const position = (locator: Locator): Promise<string> =>
  locator.evaluate((node) => getComputedStyle(node).position);

test('the demo accounts stay expanded and clear of the login card at every wide width', async ({ page }) => {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.goto('/entrar');
    await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

    const accounts = page.locator('at-demo-accounts');
    const card = accounts.locator('.at-demo-accounts__card');
    // Expanded by default at every wide width (#399).
    await expect(card).toBeVisible();
    await expect(accounts.locator('.at-demo-accounts__chip')).toBeHidden();
    await expect(card).toContainText('Prueba la demo');
    // The wide card lists the email of each account and shows the fold label.
    await expect(accounts.locator('.at-demo-accounts__email').first()).toBeVisible();
    await expect(accounts.locator('.at-demo-accounts__collapse-label')).toBeVisible();

    const accountsBox = await box(accounts);
    const loginBox = await box(page.locator('.merchant-auth__content'));
    expect(
      intersects(accountsBox, loginBox),
      `demo accounts overlap the login card at ${size.width}×${size.height}`,
    ).toBe(false);

    if (size.width >= 1024) {
      // Desktop: out of the flow, fixed beside the centred login card, clear of it.
      expect(await position(accounts)).toBe('fixed');
      expect(accountsBox.x, 'the side card starts to the right of the login card').toBeGreaterThanOrEqual(
        loginBox.x + loginBox.width,
      );
    } else {
      // Tablet: in the normal page flow, below the login card, never floating over it.
      expect(await position(accounts)).toBe('static');
      expect(accountsBox.y, 'the in-flow card starts below the login card').toBeGreaterThanOrEqual(
        loginBox.y + loginBox.height,
      );
    }

    await expectNoHorizontalOverflow(page);
  }

  // A tap fills the login from the wide layout too, and the card stays open beside it (#393).
  await page
    .getByRole('button', { name: 'Comprador: comprador@al-tiro.mx. Llenar el acceso con esta cuenta' })
    .click();
  await expect(page.getByLabel('Correo electrónico')).toHaveValue('comprador@al-tiro.mx');
  await expect(page.getByLabel('Contraseña', { exact: true })).toHaveValue('al-tiro-demo');
  await expect(page.locator('at-demo-accounts .at-demo-accounts__card')).toBeVisible();
});
