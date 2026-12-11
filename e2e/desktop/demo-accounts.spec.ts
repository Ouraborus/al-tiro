import { expect, test, type Page } from '@playwright/test';
import { box, expectNoHorizontalOverflow } from '../support/layout';

/**
 * The demo accounts from 48rem up (#383): expanded by default, never covering the login card at
 * any promised width, and still copyable. The spec loops the real widths instead of trusting one
 * project viewport, because the card moves from the page flow (tablet) to the window's top end
 * (desktop) at 64rem.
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

const expectClipboard = async (page: Page, value: string): Promise<void> => {
  await expect.poll(async () => page.evaluate(() => navigator.clipboard.readText())).toBe(value);
};

test('the demo accounts stay expanded and clear of the login card at every wide width', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);

  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.goto('/entrar');
    await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

    const accounts = page.locator('at-demo-accounts');
    const card = accounts.locator('.at-demo-accounts__card');
    // Expanded by default from 48rem, at every width in the loop.
    await expect(card).toBeVisible();
    await expect(accounts.locator('.at-demo-accounts__chip')).toBeHidden();
    await expect(card).toContainText('Prueba la demo');

    const accountsBox = await box(card);
    const loginBox = await box(page.locator('.merchant-auth__content'));
    expect(
      intersects(accountsBox, loginBox),
      `demo accounts overlap the login card at ${size.width}×${size.height}`,
    ).toBe(false);

    await expectNoHorizontalOverflow(page);
  }

  // The copy gesture works from the wide layout too.
  await page.getByRole('button', { name: 'Copiar el correo del Comprador: comprador@al-tiro.mx' }).click();
  await expectClipboard(page, 'comprador@al-tiro.mx');
});
