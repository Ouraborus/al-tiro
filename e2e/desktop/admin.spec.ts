import { expect, test } from '@playwright/test';
import { signInAdmin } from '../support/roles';
import { box, expectNoHorizontalOverflow, viewport } from '../support/layout';

/**
 * The platform admin on an iPad and a laptop (#374): the store list becomes a grid of cards and,
 * on desktop, the totals card puts the role counts beside the sales figure. Contacts stay masked.
 */

test('stores are a grid of cards and the totals use the width', async ({ page }) => {
  await signInAdmin(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const stores = page.locator('.admin__store');
  await expect(stores.first()).toBeVisible();

  if ((await stores.count()) > 1) {
    const first = await box(stores.nth(0));
    const second = await box(stores.nth(1));
    expect(Math.abs(first.y - second.y), 'two stores on one row').toBeLessThanOrEqual(1);
  }

  const sales = await box(page.locator('.admin__sales'));
  const accounts = await box(page.locator('.admin__summary .admin__accounts'));
  if (viewport(page).width >= 1024) {
    expect(accounts.x).toBeGreaterThan(sales.x + sales.width);
  } else {
    expect(accounts.y).toBeGreaterThan(sales.y);
  }
  await expectNoHorizontalOverflow(page);
});
