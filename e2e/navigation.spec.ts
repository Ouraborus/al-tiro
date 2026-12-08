import { expect, test, type Page } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';
import { enterStore, signInAdmin, signInBuyer, signInReviewer } from './support/roles';

const ALPURA = { code: '7501055901425', name: 'Leche deslactosada alpura 1 L' };

/** Fails the test on any console error or uncaught exception. */
const watchErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
};

const menuButton = (page: Page) => page.getByRole('button', { name: 'Abrir el menú' });
const menu = (page: Page) => page.getByRole('dialog', { name: 'Menú' });

const openMenu = async (page: Page) => {
  await menuButton(page).click();
  await expect(menu(page)).toBeVisible();
  return menu(page);
};

/**
 * The menu is role-aware now (ADR-0020): a buyer sees the shopper destinations, a seller the
 * store ones, a reviewer the exit checks and an admin the platform. Every test signs in as the
 * role whose menu it checks, so the sheet's entries are the product's, never a fixture's.
 */
test('a buyer reaches the shopper destinations from the menu, from any screen', async ({ page }) => {
  const errors = watchErrors(page);
  await signInBuyer(page);

  // Home: the menu lists only what a buyer can reach, and marks where you are.
  const sheet = await openMenu(page);
  await expect(sheet.getByRole('link', { name: /Inicio/ })).toHaveAttribute('aria-current', 'page');
  await expect(sheet.getByRole('link', { name: /Impacto/ })).toHaveAttribute('href', '/impacto');
  // One role per account: no seller, reviewer or admin destination for a buyer (ADR-0020).
  await expect(sheet.getByRole('link', { name: /Para comercios|Mis tiendas/ })).toHaveCount(0);
  await expect(sheet.getByRole('link', { name: /Revisiones de salida/ })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Cerrar el menú' })).toBeVisible();

  // A link closes the sheet and the router swaps the screen underneath.
  await sheet.getByRole('link', { name: /Impacto/ }).click();
  await expect(menu(page)).toBeHidden();
  await expect(page).toHaveURL(/\/impacto$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Tu impacto en números' })).toBeFocused();

  // From there, back home.
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' })).toBeFocused();

  // The store entry is not a dead end: the menu goes home.
  await enterStore(page, 'demo');
  await expect(page.getByRole('heading', { level: 1, name: 'Compra sin hacer fila' })).toBeVisible();
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);

  // Even the 404 page keeps the menu next to its own "Ir al inicio" action.
  await page.goto('/no-existe');
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);

  expect(errors).toEqual([]);
});

test("a seller's menu lists the store destinations, and the shopper home is not one of them", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const email = `nav-${uniqueSuffix()}@ejemplo.mx`;

  await signUpMerchant(page, email);

  // Before a store exists, the menu is the way to the panel and back.
  const sheet = await openMenu(page);
  await expect(sheet.getByRole('link', { name: /Mis tiendas/ })).toHaveAttribute('aria-current', 'page');
  await expect(sheet.getByRole('link', { name: /Panel de ventas/ })).toHaveAttribute('href', '/panel');
  await expect(sheet.getByRole('link', { name: /Inicio/ })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Cerrar el menú' })).toBeVisible();

  await sheet.getByRole('link', { name: /Panel de ventas/ }).click();
  await expect(page).toHaveURL(/\/panel(\?tienda=.*)?$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Cómo va tu tienda' })).toBeVisible();
  await openMenu(page);
  await expect(menu(page).getByRole('link', { name: /Panel de ventas/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await menu(page)
    .getByRole('link', { name: /Mis tiendas/ })
    .click();
  await expect(page).toHaveURL(/\/alta$/);

  const code = await createStore(page, `Abarrotes Nav ${uniqueSuffix()}`);
  await expect(page).toHaveURL(/\/alta$/);

  // A seller cannot shop with the seller account: the router sends them back to their home.
  await page.goto('/');
  await expect(page).toHaveURL(/\/alta$/);
  await page.goto(`/s/${code}`);
  await expect(page).toHaveURL(/\/alta$/);

  expect(errors).toEqual([]);
});

test('signing out from the menu clears the account and guarded screens send you back to the login', async ({
  page,
}) => {
  const email = `nav-out-${uniqueSuffix()}@ejemplo.mx`;
  await signUpMerchant(page, email);
  await createStore(page, `Abarrotes Salida ${uniqueSuffix()}`);

  await page.goto('/panel');
  await expect(page.getByRole('heading', { level: 1, name: 'Cómo va tu tienda' })).toBeVisible();
  await openMenu(page);
  await menu(page)
    .getByRole('button', { name: /Cerrar sesión/ })
    .click();

  await expect(page).toHaveURL(/\/entrar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  await expect(menuButton(page)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('al-tiro:merchant-session'))).toBeNull();

  // Back does not resurrect the seller panel: the guard sends the visitor to the login, saying
  // why and where they were going.
  await page.goBack();
  await expect(page).toHaveURL(/\/entrar\?motivo=sesion&volver=%2Falta$/);
  await expect(page.getByText('Tu sesión terminó. Entra de nuevo para seguir donde ibas.')).toBeVisible();

  // A visitor's menu only offers the public screens and the way in (ADR-0020).
  const sheet = await openMenu(page);
  await expect(sheet.getByRole('link', { name: /Inicio/ })).toHaveAttribute('href', '/');
  await expect(sheet.getByRole('link', { name: /Entrar/ })).toHaveAttribute('aria-current', 'page');
  await expect(sheet.getByRole('button', { name: /Cerrar sesión/ })).toHaveCount(0);
});

test('shoppers can leave the scanning journey from the menu without losing what they scanned', async ({
  page,
}) => {
  const errors = watchErrors(page);

  /** Opens the store door and gets to the scanner, resuming the open visit when there is one. */
  const reachScanner = async () => {
    await enterStore(page, 'demo');
    const start = page.getByRole('button', { name: 'Empezar a escanear' });
    const resume = page.getByRole('link', { name: 'Seguir comprando' });
    await expect(start.or(resume).first()).toBeVisible();
    if (await start.count()) await start.click();
    else await resume.click();
    await expect(page).toHaveURL(/\/escanear$/);
  };

  await reachScanner();
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea tus productos' })).toBeFocused();

  // Scanner: the menu is the way out of the camera.
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);

  // The cart kept what was scanned, and its own way home still works.
  await reachScanner();
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(ALPURA.code);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.getByRole('link', { name: 'Ver carrito' })).toBeVisible();
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tu carrito' })).toBeFocused();
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);

  expect(errors).toEqual([]);
});

test('a reviewer reaches the exit checks from the menu', async ({ page }) => {
  await signInReviewer(page);
  await expect(page.getByRole('heading', { level: 1, name: /Personal de apoyo/ })).toBeVisible();
  await page.getByRole('link', { name: /Verificar comprobante/ }).click();
  await expect(page).toHaveURL(/\/staff\/verificar$/);

  await openMenu(page);
  await expect(menu(page).getByRole('link', { name: /Revisiones de salida/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(menu(page).getByRole('link', { name: /Inicio|Mis tiendas|Panel de ventas/ })).toHaveCount(0);
  await menu(page)
    .getByRole('link', { name: /Revisiones de salida/ })
    .click();
  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByRole('heading', { level: 1, name: /Personal de apoyo/ })).toBeVisible();
});

test('an admin lands on the platform overview and the guard keeps the other roles out', async ({ page }) => {
  const errors = watchErrors(page);
  await signInAdmin(page);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Administración' })).toBeVisible();

  const sheet = await openMenu(page);
  await expect(sheet.getByRole('link', { name: /Administración/ })).toHaveAttribute('aria-current', 'page');
  await expect(sheet.getByRole('link', { name: /Inicio|Mis tiendas|Revisiones de salida/ })).toHaveCount(0);

  // The shopper home and the seller screens belong to other roles: the router sends the admin
  // to its own home instead of letting it open a screen it cannot use.
  await page.goto('/');
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto('/alta');
  await expect(page).toHaveURL(/\/admin$/);

  expect(errors).toEqual([]);
});
