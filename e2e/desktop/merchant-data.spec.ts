import { expect, test } from '@playwright/test';
import { signInSeller } from '../support/roles';
import {
  box,
  collapseDemoNotice,
  expectAboveTheFold,
  expectNoHorizontalOverflow,
  viewport,
} from '../support/layout';

/**
 * The seller's panel and catalog on an iPad and a laptop (#372): the panel widens its column and,
 * on desktop, puts the sales and exit-check cards side by side; the catalog reads like a table.
 */

test('the panel uses the width: sales and exit checks side by side on desktop', async ({ page }) => {
  await signInSeller(page);
  await page.goto('/panel');
  await expect(page.getByRole('heading', { level: 1, name: 'Cómo va tu tienda' })).toBeVisible();
  const sales = page.locator('.merchant-metrics__sales');
  const checks = page.locator('.merchant-metrics__checks');
  await expect(sales).toBeVisible();
  await expect(checks).toBeVisible();

  const salesBox = await box(sales);
  const checksBox = await box(checks);
  if (viewport(page).width >= 1024) {
    expect(Math.abs(salesBox.y - checksBox.y), 'same row').toBeLessThanOrEqual(1);
    expect(checksBox.x).toBeGreaterThan(salesBox.x + salesBox.width);
  } else {
    expect(checksBox.y).toBeGreaterThan(salesBox.y);
  }
  // The demo notice is part of the demo-mode band (#398); fold it so this measures the panel's
  // own layout promise, not the height of the demo-only banner.
  await collapseDemoNotice(page);
  await expectAboveTheFold(page, page.locator('.merchant-metrics__amount'));
  await expectNoHorizontalOverflow(page);
});

test('the catalog lists products with the price at the end of the row', async ({ page }) => {
  await signInSeller(page);
  await page.goto('/panel');
  await page.getByRole('link', { name: 'Productos' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Productos de tu tienda' })).toBeVisible();
  const row = page.locator('.merchant-products__list-row').first();
  await expect(row).toBeVisible();

  const rowBox = await box(row);
  const priceBox = await box(row.locator('.at-row__meta'));
  const titleBox = await box(row.locator('.at-row__title'));
  expect(Math.abs(priceBox.y - titleBox.y), 'price on the title line').toBeLessThanOrEqual(8);
  expect(priceBox.x).toBeGreaterThan(rowBox.x + rowBox.width / 2);

  await expect(page.getByRole('button', { name: 'Escanear producto' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Escribir código' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
