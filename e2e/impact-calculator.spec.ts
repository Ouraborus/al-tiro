import { expect, test, type Page } from '@playwright/test';

/**
 * `/impacto` (#24): the public savings calculator. It is static (no API), so the test runs
 * against the built PWA on its own. It checks the default reading, that changing an assumption
 * updates and announces the result, that the form is keyboard and label accessible, and that the
 * page reflows at 320 px with 200% text without horizontal scrolling.
 */

const watchErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
};

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: 'Tu impacto en números' });

test('impact: an assumption change updates and announces the result', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/impacto');

  await expect(heading(page)).toBeVisible();
  await expect(heading(page)).toBeFocused();
  await expect(page).toHaveTitle('Tu impacto en números · Al Tiro');

  const perStore = page.locator('.impact__price at-price');
  await expect(perStore).toHaveAttribute('centavos', '1786050');
  await expect(page.locator('.impact__stat-value').first()).toHaveText('10.1 h');
  await expect(page.locator('.impact__value-label')).toContainText('tiempo');
  await expect(page.locator('.impact__reading-body')).toContainText('2.8%');
  // One store has its reading above: the chain block must not repeat it.
  await expect(page.locator('.impact__chain')).toBeHidden();

  // The three documented scenarios move the minutes field and the whole result.
  await page.getByRole('button', { name: 'Agresivo' }).click();
  await expect(page.locator('#impact-minutes')).toHaveValue('1.4');
  await expect(perStore).toHaveAttribute('centavos', '2778300');
  await expect(page.locator('.impact__announce')).toContainText('Resultado actualizado');

  // The chain preset keeps the per-store number and shows the chain scale.
  await page.getByRole('button', { name: '3,346 tiendas' }).click();
  await expect(page.locator('#impact-stores')).toHaveValue('3346');
  await expect(page.locator('.impact__chain')).toBeVisible();
  await expect(page.locator('.impact__chain .impact__block-title')).toHaveText('En 3,346 tiendas');
  await expect(page.locator('.impact__chain .impact__stat-value').nth(1)).toHaveText('$92,961,918.00');
  await expect(perStore).toHaveAttribute('centavos', '2778300');

  // Every money and rate is labelled as an assumption or a public/derived figure.
  for (const label of [
    'Compras por tienda al día',
    'Minutos de caja liberados por compra',
    'Costo por minuto de personal',
    'Mensualidad por tienda',
  ]) {
    await expect(page.getByLabel(new RegExp(label))).toBeVisible();
  }

  expect(errors).toEqual([]);
});

test('impact: the form works with the keyboard and rejects out-of-range values', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/impacto');

  const baskets = page.getByLabel(/Compras por tienda al día/);
  await baskets.focus();
  await baskets.selectText();
  await page.keyboard.type('900');
  await page.keyboard.press('Tab');
  await expect(page.locator('.impact__price at-price')).toHaveAttribute('centavos', '2381400');
  await expect(page.locator('.impact__announce')).toContainText('Resultado actualizado');

  const minutes = page.getByLabel(/Minutos de caja liberados/);
  await minutes.focus();
  await minutes.selectText();
  await page.keyboard.type('9');
  await page.keyboard.press('Tab');
  await expect(minutes).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#impact-minutes-error')).toContainText('un decimal');
  // The last valid result stays on screen; nothing is invented from an invalid entry.
  await expect(page.locator('.impact__price at-price')).toHaveAttribute('centavos', '2381400');

  // The honesty note and the public sources are part of the page, not hidden behind a hover.
  await expect(page.getByRole('heading', { name: 'Lo que esta cuenta no dice' })).toBeVisible();
  await expect(page.locator('.impact__source-link')).toHaveCount(6);

  expect(errors).toEqual([]);
});

test('impact: 320 px and 200% text reflow without horizontal clipping', async ({ page }) => {
  const errors = watchErrors(page);
  // The guide's method: 360×780 with the root font size at 32 px (200% of 16 px).
  await page.goto('/impacto');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  await expect(page.getByRole('heading', { level: 1, name: 'Tu impacto en números' })).toBeVisible();
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 780 });
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth, `${width}px at 200% text`).toBeLessThanOrEqual(overflow.clientWidth + 1);
  }

  // The primary action is the last element, reachable in the thumb zone without clipping.
  const demo = page.getByRole('link', { name: 'Probar la demostración' });
  await demo.scrollIntoViewIfNeeded();
  await expect(demo).toBeInViewport();
  expect(await demo.evaluate((node) => node.getBoundingClientRect().width)).toBeLessThanOrEqual(280);

  expect(errors).toEqual([]);
});
