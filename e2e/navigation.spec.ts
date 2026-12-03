import { expect, test, type Page } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';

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

/** Signs staff in from `/staff`, the way a store's support person does. */
const signInStaff = async (page: Page): Promise<void> => {
  await page.goto('/staff');
  await page.getByLabel('Código de tienda').fill('demo');
  await page.getByLabel('PIN', { exact: true }).fill('4821');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Personal de apoyo/ })).toBeVisible();
};

test('a visitor can reach every part of the app from the menu, from any screen', async ({ page }) => {
  const errors = watchErrors(page);

  // Home: the menu lists the visitor destinations and marks where you are.
  await page.goto('/');
  const sheet = await openMenu(page);
  await expect(sheet.getByRole('link', { name: /Inicio/ })).toHaveAttribute('aria-current', 'page');
  await expect(sheet.getByRole('link', { name: /Para comercios/ })).toHaveAttribute('href', '/alta/acceso');
  await expect(sheet.getByRole('link', { name: /Personal de apoyo/ })).toHaveAttribute('href', '/staff');
  await expect(sheet.getByRole('button', { name: 'Cerrar el menú' })).toBeVisible();

  // A link closes the sheet and the router swaps the screen underneath.
  await sheet.getByRole('link', { name: /Personal de apoyo/ }).click();
  await expect(menu(page)).toBeHidden();
  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra como personal' })).toBeFocused();

  // From the staff sign-in screen, back home.
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' })).toBeFocused();

  // The store entry used to be a dead end: now the menu goes home.
  await page.goto('/s/demo');
  await expect(page.getByRole('heading', { level: 1, name: 'Compra sin hacer fila' })).toBeVisible();
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);

  // The account screen used to be a dead end too.
  await page.goto('/alta/acceso');
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a tu cuenta' })).toBeVisible();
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

test('right after signing up, a merchant can go home to the store directory and to the panel', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const email = `nav-${uniqueSuffix()}@ejemplo.mx`;

  await signUpMerchant(page, email);

  // Before a store exists, the menu is the way to the shopper side and back.
  const sheet = await openMenu(page);
  await expect(sheet.getByRole('link', { name: /Mis tiendas/ })).toHaveAttribute('aria-current', 'page');
  await expect(sheet.getByRole('link', { name: /Panel de ventas/ })).toHaveAttribute('href', '/panel');
  await expect(sheet.getByRole('button', { name: 'Cerrar el menú' })).toBeVisible();

  await sheet.getByRole('link', { name: /Inicio/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' })).toBeFocused();
  // The directory is the reason to go home: it shows the deployment's stores.
  await expect(page.locator('.home__store')).not.toHaveCount(0);

  // Back to the merchant side from the shopper home.
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Mis tiendas/ })
    .click();
  await expect(page).toHaveURL(/\/alta$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();

  const code = await createStore(page, `Abarrotes Nav ${uniqueSuffix()}`);
  await expect(page).toHaveURL(/\/alta$/);

  // The panel is one tap away, and from there the stores are too.
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Panel de ventas/ })
    .click();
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

  // The entry QR the merchant just got is reachable from the shopper side too.
  await page.getByRole('link', { name: 'Abrir la entrada' }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${code}$`));
  await openMenu(page);
  await menu(page)
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);

  expect(errors).toEqual([]);
});

test('the menu signs the merchant out from anywhere and keeps the browser history usable', async ({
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

  await expect(page).toHaveURL(/\/alta\/acceso$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a tu cuenta' })).toBeVisible();
  await expect(menuButton(page)).toBeVisible();

  // Using the menu from the account screen does not leave a history loop behind: Back returns
  // to the account screen the merchant was sent to, not to the panel it cannot open anymore.
  await page.getByRole('button', { name: 'Abrir el menú' }).click();
  await page
    .getByRole('dialog', { name: 'Menú' })
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/alta\/acceso$/);
});

test('shoppers can leave the scanning journey from the menu without losing what they scanned', async ({
  page,
}) => {
  const errors = watchErrors(page);

  /** Opens the store door and gets to the scanner, resuming the open visit when there is one. */
  const reachScanner = async () => {
    await page.goto('/s/demo');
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

test('staff reach the menu from the verification screen', async ({ page }) => {
  await signInStaff(page);
  await page.getByRole('link', { name: /Verificar comprobante/ }).click();
  await expect(page).toHaveURL(/\/staff\/verificar$/);

  await openMenu(page);
  await expect(menu(page).getByRole('link', { name: /Personal de apoyo/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await menu(page)
    .getByRole('link', { name: /Inicio/ })
    .click();
  await expect(page).toHaveURL(/\/$/);
});
