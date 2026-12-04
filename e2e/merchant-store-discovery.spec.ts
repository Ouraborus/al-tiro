import { expect, test, type Browser, type Page } from '@playwright/test';
import { createStore, signInMerchant, signUpMerchant, uniqueSuffix } from './support/merchant';

/** A second browser context: its own localStorage, i.e. a phone that never used this account. */
const freshDevice = async (browser: Browser, baseURL: string | undefined): Promise<Page> => {
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
    viewport: { width: 360, height: 780 },
  });
  return context.newPage();
};

test('a returning merchant on a fresh device finds the store, the payment step and the panel', async ({
  page,
  browser,
  baseURL,
}) => {
  const email = `descubre-${uniqueSuffix()}@ejemplo.mx`;
  const storeName = `Abarrotes Descubre ${uniqueSuffix()}`;

  // Device 1: the merchant creates the account and the store, then closes the tab.
  await signUpMerchant(page, email);
  await createStore(page, storeName);

  // Device 2: a new browser context with no localStorage, only the email and password.
  const device = await freshDevice(browser, baseURL);
  try {
    await signInMerchant(device, email);

    // The store list comes from the API, not from the device: the fresh phone sees it.
    const storeList = device.getByRole('region', { name: 'Tus tiendas' });
    await expect(storeList.getByRole('heading', { level: 2, name: 'Tus tiendas' })).toBeVisible();
    await expect(storeList.getByText(storeName, { exact: true })).toBeVisible();
    // Under the production default a merchant store runs in hackathon demo mode (#31).
    await expect(storeList.getByText('Modo demostración')).toBeVisible();

    // Step 2 is reachable for this store, with its own id in the URL.
    const connect = storeList.getByRole('link', { name: 'Conectar mis cobros' });
    const connectHref = await connect.getAttribute('href');
    expect(connectHref).toMatch(/^\/alta\/pagos\/[\w-]+$/);
    await connect.click();
    await expect(device).toHaveURL(/\/alta\/pagos\/[\w-]+$/);
    await expect(device.getByRole('heading', { level: 1, name: 'Conecta tu cuenta de pey' })).toBeVisible();
    await expect(device.locator('.merchant-payments__url')).toContainText('/v1/webhooks/payments');

    // Back on the list, the dashboard opens on the same store.
    await device.goBack();
    await expect(device.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();
    await expect(
      device.getByRole('region', { name: 'Tus tiendas' }).getByText(storeName, { exact: true }),
    ).toBeVisible();

    await device.getByRole('link', { name: 'Ver mis métricas' }).click();
    // The link preselects the store with `?tienda=`; `/panel` validates it against the API list.
    await expect(device).toHaveURL(/\/panel(\?tienda=[\w-]+)?$/);
    await expect(device.getByRole('heading', { level: 1, name: 'Cómo va tu tienda' })).toBeVisible();
    await expect(device.locator('.merchant-metrics__store')).toHaveText(storeName);
    // One store needs no picker; the dashboard is the new store's own (no sales yet), never
    // the "Primero da de alta tu tienda" state.
    await expect(device.locator('.merchant-metrics__stores')).toHaveCount(0);
    await expect(device.getByRole('heading', { level: 2, name: 'Aún no hay ventas' })).toBeVisible();
    await expect(device.getByRole('heading', { level: 2, name: 'Primero da de alta tu tienda' })).toHaveCount(
      0,
    );
  } finally {
    await device.context().close();
  }
});

test('a different merchant on the same browser never sees that store', async ({ page, browser, baseURL }) => {
  const ownerEmail = `dueno-${uniqueSuffix()}@ejemplo.mx`;
  const storeName = `Abarrotes Privado ${uniqueSuffix()}`;
  await signUpMerchant(page, ownerEmail);
  await createStore(page, storeName);

  const otherEmail = `otro-${uniqueSuffix()}@ejemplo.mx`;
  const device = await freshDevice(browser, baseURL);
  try {
    await signUpMerchant(device, otherEmail);

    // A brand-new merchant owns no stores: `/alta` keeps the create form and hides the list.
    await expect(device.getByRole('heading', { level: 1, name: 'Da de alta tu tienda' })).toBeVisible();
    await expect(device.getByRole('region', { name: 'Tus tiendas' })).toHaveCount(0);
    await expect(device.getByText(storeName)).toHaveCount(0);

    await device.goto('/panel');
    await expect(
      device.getByRole('heading', { level: 2, name: 'Primero da de alta tu tienda' }),
    ).toBeVisible();
    await expect(device.locator('.merchant-metrics__store')).toHaveCount(0);
  } finally {
    await device.context().close();
  }
});
