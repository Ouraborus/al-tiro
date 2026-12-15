import { expect, test, type Page } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from '../support/merchant';
import { box, expectAboveTheFold, expectNoHorizontalOverflow, viewport } from '../support/layout';

/**
 * Merchant setup at an iPad and a laptop (#371): the store list becomes a card grid, the create
 * form and the pey credentials keep a readable measure, the entry QR turns into a printable
 * poster and the staff screen puts the reviewers beside the add panel. Every test creates its own
 * seller, so the parallel tablet and desktop projects never depend on shared demo state.
 */

/** Every width the responsive foundation promises, not only the two project viewports (#367). */
const WIDTHS = [768, 834, 1024, 1280, 1440] as const;

const heightFor = (width: number): number => (width >= 1024 ? 800 : 1194);

const expectNoOverflowAtEveryWidth = async (page: Page): Promise<void> => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: heightFor(width) });
    await expectNoHorizontalOverflow(page);
  }
};

/** Asserts that a box is horizontally centred in the window. */
const expectCentred = async (page: Page, locator: Parameters<typeof box>[0]): Promise<void> => {
  const rect = await box(locator);
  const { width } = viewport(page);
  expect(Math.abs(rect.x - (width - rect.x - rect.width)), 'centred in the window').toBeLessThanOrEqual(2);
};

/** How many cards share the first row of the stores grid. */
const firstRowColumns = async (page: Page): Promise<number> => {
  const cards = page.locator('.onboarding__store');
  const count = await cards.count();
  expect(count).toBeGreaterThan(0);
  const first = await box(cards.first());
  let columns = 1;
  for (let index = 1; index < count; index += 1) {
    const candidate = await box(cards.nth(index));
    if (Math.abs(candidate.y - first.y) > 1) break;
    columns += 1;
  }
  return columns;
};

test('/alta lists the stores as a card grid and keeps the create form in a 36rem card', async ({ page }) => {
  const suffix = uniqueSuffix();
  const stores = [`Abarrotes Norte ${suffix}`, `Abarrotes Centro ${suffix}`, `Abarrotes Sur ${suffix}`];

  await signUpMerchant(page, `alta-grid-${suffix}@ejemplo.mx`);
  for (const [index, name] of stores.entries()) {
    if (index > 0) await page.getByRole('button', { name: 'Dar de alta otra tienda' }).click();
    await createStore(page, name);
  }

  await page.goto('/alta');
  await expect(page.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();
  await expect(page.locator('.onboarding__store')).toHaveCount(stores.length);

  const columns = await firstRowColumns(page);
  expect(columns, 'store columns at the project width').toBe(viewport(page).width >= 1024 ? 3 : 2);

  const contentBox = await box(page.locator('.onboarding__content'));
  expect(contentBox.width, 'screen column width').toBeLessThanOrEqual(64 * 16 + 1);

  const form = page.locator('.onboarding__form');
  const formBox = await box(form);
  expect(formBox.width, 'create form card width').toBeLessThanOrEqual(36 * 16 + 1);
  // The form lines up with the store grid's start edge, under the "Tus tiendas" heading.
  const gridBox = await box(page.locator('.onboarding__store-list'));
  expect(Math.abs(formBox.x - gridBox.x), 'form aligned with the grid').toBeLessThanOrEqual(1);

  // The optional MCP pointer is present and still a real 44 px link at tablet and desktop.
  const mcp = page.getByRole('link', { name: 'Conoce el servidor MCP' });
  await expect(mcp).toBeVisible();
  await expect(mcp).toHaveAttribute('href', '/mcp');
  expect((await box(mcp)).height, 'MCP link touch target').toBeGreaterThanOrEqual(44);

  await expectNoOverflowAtEveryWidth(page);
});

test('/alta/pagos puts the pey instructions beside the credential form on desktop', async ({ page }) => {
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `alta-pagos-${suffix}@ejemplo.mx`);
  await createStore(page, `Abarrotes Pagos ${suffix}`);

  await page.getByRole('link', { name: 'Conectar mis cobros con pey' }).click();
  await expect(page).toHaveURL(/\/alta\/pagos\/[\w-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Conecta tu cuenta de pey' })).toBeVisible();

  const form = page.locator('.merchant-payments__form-fields');
  const help = page.locator('.merchant-payments__webhook');
  await expect(form).toBeVisible();
  await expect(help).toBeVisible();
  await expect(help.getByRole('heading', { level: 2, name: 'Pega esta URL en pey' })).toBeVisible();

  const formBox = await box(form);
  const helpBox = await box(help);
  expect(formBox.width, 'credential form measure').toBeLessThanOrEqual(36 * 16 + 1);
  if (viewport(page).width >= 1024) {
    expect(Math.abs(formBox.y - helpBox.y), 'same row on desktop').toBeLessThanOrEqual(1);
    expect(helpBox.x).toBeGreaterThan(formBox.x + formBox.width);
  } else {
    expect(helpBox.y, 'instructions above the form on iPad').toBeLessThan(formBox.y);
  }

  await expectNoOverflowAtEveryWidth(page);
});

test('the store entry is a centred, printable poster', async ({ page }) => {
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `alta-entrada-${suffix}@ejemplo.mx`);
  await createStore(page, `Abarrotes Entrada ${suffix}`);

  await page.getByRole('link', { name: 'Abrir la entrada' }).click();
  await expect(page).toHaveURL(/\/alta\/tienda\/[\w-]+\/entrada$/);
  await expect(page.getByRole('heading', { level: 1, name: 'La entrada de tu tienda' })).toBeVisible();

  const card = page.locator('.merchant-entry__card');
  await expect(card).toBeVisible();
  const cardBox = await box(card);
  expect(cardBox.width, 'poster width').toBeLessThanOrEqual(32 * 16 + 1);
  await expectCentred(page, card);
  await expectAboveTheFold(page, page.getByRole('img', { name: /QR de entrada de / }));

  // Printing keeps the poster alone: no band and no way back on the sheet.
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.merchant-entry__band')).toBeHidden();
  await expect(page.locator('.merchant-entry__back')).toBeHidden();
  await expect(card).toBeVisible();
  await expect(page.getByRole('img', { name: /QR de entrada de / })).toBeVisible();
  await page.emulateMedia({ media: 'screen' });

  await expectNoOverflowAtEveryWidth(page);
});

test('/alta/equipo puts the reviewers on the left and the add panel on the right', async ({ page }) => {
  const suffix = uniqueSuffix();
  const reviewerName = `Revisor Mesa ${suffix}`;
  const reviewerEmail = `revisor-mesa-${suffix}@ejemplo.mx`;
  const firstStore = `Abarrotes Equipo Uno ${suffix}`;
  const secondStore = `Abarrotes Equipo Dos ${suffix}`;

  await signUpMerchant(page, `alta-equipo-${suffix}@ejemplo.mx`);
  await createStore(page, firstStore);
  await page.getByRole('button', { name: 'Dar de alta otra tienda' }).click();
  await createStore(page, secondStore);

  await page.goto('/alta/equipo');
  await expect(page.getByRole('heading', { level: 1, name: 'Tu equipo' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Aún no tienes revisores' })).toBeVisible();

  // This screen nests the band in its content wrapper; the layout still runs it edge to edge.
  const { width } = viewport(page);
  const band = await box(page.locator('.merchant-staff__band'));
  expect(band.x).toBeLessThanOrEqual(0.5);
  expect(band.width).toBeGreaterThanOrEqual(width - 1);
  await expectAboveTheFold(page, page.getByRole('button', { name: 'Agregar revisor' }));

  await page.getByRole('button', { name: 'Agregar revisor' }).click();
  const sheet = page.getByRole('dialog', { name: 'Agregar revisor' });
  await expect(sheet).toBeVisible();

  // The store choices read in columns from 48rem, one target per column.
  const options = sheet.locator('.merchant-staff__store-option');
  await expect(options).toHaveCount(2);
  await options.first().scrollIntoViewIfNeeded();
  const firstOption = await box(options.first());
  const secondOption = await box(options.nth(1));
  expect(Math.abs(firstOption.y - secondOption.y), 'checkbox row').toBeLessThanOrEqual(2);
  expect(secondOption.x).toBeGreaterThan(firstOption.x + firstOption.width);

  await sheet.getByLabel('Nombre').fill(reviewerName);
  await sheet.getByLabel('Correo electrónico').fill(reviewerEmail);
  await sheet.getByLabel('Contraseña temporal').fill('clave temporal e2e');
  const checkboxes = sheet.getByRole('checkbox');
  await checkboxes.nth(0).check();
  await checkboxes.nth(1).check();
  await sheet.getByRole('button', { name: 'Crear revisor' }).click();

  await expect(page.getByRole('region', { name: 'Comparte estos datos con tu revisor' })).toBeVisible();
  await expect(page.locator('.merchant-staff__name').filter({ hasText: reviewerName })).toBeVisible();

  const list = page.locator('.merchant-staff__list');
  const add = page.locator('.merchant-staff__panel .merchant-staff__add');
  await expect(list).toBeVisible();
  await expect(add).toBeVisible();
  const listBox = await box(list);
  const addBox = await box(add);
  if (viewport(page).width >= 1024) {
    expect(addBox.x, 'add panel on the right').toBeGreaterThan(listBox.x + listBox.width);
  } else {
    expect(addBox.y, 'add action above the list on iPad').toBeLessThan(listBox.y);
  }

  await expectNoOverflowAtEveryWidth(page);
});
