import { expect, test } from '@playwright/test';
import { signInBuyer } from '../support/roles';
import { box, expectNoHorizontalOverflow, viewport } from '../support/layout';

/**
 * The responsive foundation (#367) at an iPad portrait (`tablet`) and a laptop (`desktop`): the
 * band runs edge to edge, the content sits in a centred column, and the app menu opens as a
 * centred dialog instead of a sheet glued to the bottom of the window.
 */

test('the band is full-bleed and the content is a centred column', async ({ page }) => {
  await signInBuyer(page);
  const { width } = viewport(page);
  const band = page.locator('.at-screen > .at-band').first();
  const bandBox = await box(band);
  expect(bandBox.x).toBeLessThanOrEqual(0.5);
  expect(bandBox.width).toBeGreaterThanOrEqual(width - 1);

  const content = page.locator('.at-screen > :not(.at-band, .at-dock)').first();
  const contentBox = await box(content);
  const left = contentBox.x;
  const right = width - (contentBox.x + contentBox.width);
  expect(Math.abs(left - right), 'centred').toBeLessThanOrEqual(2);
  await expectNoHorizontalOverflow(page);
});

test('the app menu opens as a centred dialog', async ({ page }) => {
  await signInBuyer(page);
  await page.getByRole('button', { name: 'Abrir el menú' }).click();
  const menu = page.getByRole('dialog', { name: 'Menú' });
  await expect(menu).toBeVisible();
  // Wait for the rise to settle before measuring.
  await expect.poll(async () => menu.evaluate((el) => getComputedStyle(el).transform)).toBe('none');
  const size = viewport(page);
  const rect = await box(menu);
  expect(Math.abs(rect.x + rect.width / 2 - size.width / 2), 'horizontally centred').toBeLessThanOrEqual(2);
  expect(rect.y + rect.height, 'not glued to the bottom edge').toBeLessThan(size.height - 8);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('public screens have no horizontal overflow', async ({ page }) => {
  for (const path of ['/', '/entrar', '/privacidad', '/mcp', '/no-existe']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
});
