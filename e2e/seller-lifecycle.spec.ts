import { expect, test, type APIRequestContext } from '@playwright/test';
import { createStore, signInMerchant, signUpMerchant, uniqueSuffix } from './support/merchant';
import { enterStore, signInBuyer, signOut } from './support/roles';

/**
 * #387: one freshly signed-up seller runs the whole self-service lifecycle without an operator:
 * register a store, rename it, load its catalog, add and remove a reviewer, try the pey connection
 * in hackathon demo mode, sell one unit through the simulated bank and finally archive the store.
 *
 * Every screen is driven the way the seller uses it on a phone (360×780, fake adapters from the
 * Playwright webServer). The store starts with the deployment's catalog template, so the sale in
 * the sixth step uses that copied catalog after the step-three product is removed.
 */

const PRODUCT = { barcode: '96385074', name: 'Pan de caja grande', price: '42.50' };
const RENAMED_PRODUCT = 'Pan de caja integral';
/** A unit product of the copied demonstration catalog: the shelf price is known. */
const SALE_PRODUCT = { barcode: '7501055901425', name: 'Leche deslactosada alpura 1 L' };
const BUYER_PHONE = '5512345678';

/** The entry codes the buyer directory currently lists (the same endpoint as the landing page). */
const directoryCodes = async (request: APIRequestContext): Promise<string[]> => {
  const response = await request.get('/v1/stores/directory');
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { stores: { entryCode: string }[] };
  return body.stores.map((store) => store.entryCode);
};

test('a seller runs the self-service lifecycle from sign-up to archived store', async ({ page }) => {
  test.setTimeout(120_000);

  const suffix = uniqueSuffix();
  const email = `ciclo-${suffix}@ejemplo.mx`;
  const reviewerName = `Revisor Ciclo ${suffix}`;
  const reviewerEmail = `revisor-ciclo-${suffix}@ejemplo.mx`;
  const storeName = `Abarrotes Ciclo ${suffix}`;
  const renamedStore = `Tienda Ciclo ${suffix}`;

  let entryCode = '';
  let storeId = '';
  let productsUrl = '';

  await test.step('register a store and find it in the buyer directory', async () => {
    await signUpMerchant(page, email);
    entryCode = await createStore(page, storeName, 'CDMX');

    expect(await directoryCodes(page.request)).toContain(entryCode);

    // The printed QR is for shoppers: the seller signs out and a buyer opens it.
    await signOut(page);
    await signInBuyer(page);
    await enterStore(page, entryCode);
    await expect(page.getByRole('heading', { level: 1, name: 'Escanea tus productos' })).toBeVisible();

    await signOut(page);
    await signInMerchant(page, email);
  });

  await test.step('rename the store from the onboarding screen', async () => {
    await page.goto('/alta');
    const stores = page.getByRole('region', { name: 'Tus tiendas' });
    await expect(stores.getByRole('heading', { level: 3, name: storeName })).toBeVisible();

    // The edit sheet starts with the current name; the entry code and QR do not change.
    await stores.getByRole('button', { name: `Editar ${storeName}` }).click();
    const edit = page.getByRole('dialog', { name: 'Editar tienda' });
    await expect(edit.getByLabel('Nombre de la tienda')).toHaveValue(storeName);
    await edit.getByLabel('Nombre de la tienda').fill(renamedStore);
    await edit.getByLabel('Sucursal (opcional)').fill('');
    await edit.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(edit).toBeHidden();
    await expect(stores.getByRole('heading', { level: 3, name: renamedStore })).toBeVisible();
    // The store kept its entry code: the buyer directory still lists the same QR.
    expect(await directoryCodes(page.request)).toContain(entryCode);
  });

  await test.step('load, reprice, rename and remove a catalog product', async () => {
    await page.goto('/panel');
    await page.getByRole('link', { name: 'Productos' }).click();
    await expect(page).toHaveURL(/\/panel\/productos\?tienda=[\w-]+$/);
    productsUrl = page.url();
    storeId = new URL(productsUrl).searchParams.get('tienda') ?? '';
    expect(storeId).not.toBe('');
    await expect(page.getByRole('heading', { level: 1, name: 'Productos de tu tienda' })).toBeVisible();

    // Manual entry is the camera-free path that also works in CI.
    await page.getByRole('button', { name: 'Escribir código' }).click();
    await expect(page.getByRole('dialog', { name: 'Escribe el código' })).toBeVisible();
    await page.getByLabel('Código de barras').fill(PRODUCT.barcode);
    await page.getByRole('button', { name: 'Buscar producto' }).click();

    const sheet = page.getByRole('dialog', { name: 'Producto nuevo' });
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Nombre del producto').fill(PRODUCT.name);
    await sheet.getByLabel('Precio').fill(PRODUCT.price.replace('.', ','));
    await sheet.getByRole('button', { name: 'Agregar producto' }).click();
    await expect(page.getByText(`Listo: ${PRODUCT.name} a $${PRODUCT.price}`)).toBeVisible();

    // Reprice in place: tapping the recent row opens the edit sheet prefilled.
    const recent = page.locator('.merchant-products__recent-row', { hasText: PRODUCT.name });
    await expect(recent).toHaveCount(1);
    await recent.click();
    const edit = page.getByRole('dialog', { name: 'Ya está en tu tienda' });
    await expect(edit.getByLabel('Precio')).toHaveValue(PRODUCT.price);
    await edit.getByLabel('Precio').fill('45,90');
    await edit.getByRole('button', { name: 'Guardar precio' }).click();
    await expect(page.getByText(`Listo: ${PRODUCT.name} a $45.90`)).toBeVisible();

    // Rename it from the catalog list, then remove it behind its own confirmation.
    const listRow = page.locator('.merchant-products__list-row', { hasText: PRODUCT.name });
    await expect(listRow).toHaveCount(1);
    await listRow.click();
    const rename = page.getByRole('dialog', { name: 'Ya está en tu tienda' });
    await rename.getByLabel('Nombre del producto').fill(RENAMED_PRODUCT);
    await rename.getByRole('button', { name: 'Guardar precio' }).click();
    await expect(page.getByText(`Listo: ${RENAMED_PRODUCT} a $45.90`)).toBeVisible();

    const renamedRow = page.locator('.merchant-products__list-row', { hasText: RENAMED_PRODUCT });
    await expect(renamedRow).toHaveCount(1);
    await renamedRow.click();
    const removeEdit = page.getByRole('dialog', { name: 'Ya está en tu tienda' });
    await removeEdit.getByRole('button', { name: 'Quitar del catálogo' }).click();
    const confirm = page.getByRole('dialog', { name: `¿Quitar ${RENAMED_PRODUCT} del catálogo?` });
    await expect(confirm).toContainText(
      'Ya no se podrá escanear en tu tienda. Las compras pasadas no cambian.',
    );
    await confirm.getByRole('button', { name: 'Quitar del catálogo' }).click();
    await expect(page.getByText(`Quitaste ${RENAMED_PRODUCT} del catálogo`)).toBeVisible();
    await expect(page.locator('.merchant-products__list-row', { hasText: RENAMED_PRODUCT })).toHaveCount(0);
  });

  await test.step('add a reviewer with the store and then remove their access', async () => {
    await page.goto('/alta/equipo');
    await expect(page.getByRole('heading', { level: 1, name: 'Tu equipo' })).toBeVisible();

    await page.getByRole('button', { name: 'Agregar revisor' }).click();
    const add = page.getByRole('dialog', { name: 'Agregar revisor' });
    await add.getByLabel('Nombre').fill(reviewerName);
    await add.getByLabel('Correo electrónico').fill(reviewerEmail);
    await add.getByLabel('Contraseña temporal').fill('clave temporal e2e');
    await add.getByRole('checkbox', { name: renamedStore }).check();
    await add.getByRole('button', { name: 'Crear revisor' }).click();

    await expect(page.getByRole('region', { name: 'Comparte estos datos con tu revisor' })).toContainText(
      reviewerEmail,
    );
    const reviewerRow = page.locator('.merchant-staff__reviewer', { hasText: reviewerName });
    await expect(reviewerRow).toHaveCount(1);
    await expect(reviewerRow.getByText(renamedStore)).toBeVisible();

    // Removing the reviewer is destructive and always asks first.
    await page.getByRole('button', { name: `Quitar el acceso a ${reviewerName}` }).click();
    const remove = page.getByRole('dialog', { name: `¿Quitar a ${reviewerName}?` });
    await expect(remove).toContainText('Su sesión se cierra de inmediato.');
    await remove.getByRole('button', { name: 'Quitar acceso' }).click();
    await expect(page.locator('.merchant-staff__reviewer', { hasText: reviewerName })).toHaveCount(0);
  });

  await test.step('try the pey connection in demo mode and disconnect it', async () => {
    await page.goto(`/alta/pagos/${storeId}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Conecta tu cuenta de pey' })).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Demostración del Hackatón México 2026' }),
    ).toBeVisible();

    // Test values only: in demo mode the keys are neither sent to pey nor stored.
    await page.getByLabel('Llave de API de pey').fill('pk_test_e2e_123456');
    await page.getByLabel('Secreto del webhook').fill('whsec_e2e_123456');
    await page.getByRole('button', { name: 'Probar la conexión' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Tus cobros ya están listos' })).toBeFocused();
    await expect(page.locator('.merchant-payments__status .at-badge')).toHaveText('Modo demostración');

    await page.getByRole('button', { name: 'Dar de baja mi cuenta de cobro' }).click();
    await expect(page.getByRole('heading', { level: 2, name: '¿Dar de baja tu cuenta?' })).toBeVisible();
    await page.getByRole('button', { name: 'Sí, dar de baja' }).click();
    // Back to the connect form: the demo account is gone and the store is ready to reconnect.
    await expect(page.getByLabel('Llave de API de pey')).toBeVisible();
    await expect(page.locator('.merchant-payments__status')).toHaveCount(0);
  });

  await test.step('sell one unit through the simulated bank and see it in the panel', async () => {
    await signOut(page);
    await signInBuyer(page);
    await enterStore(page, entryCode);

    await page.getByRole('button', { name: 'Escribir código' }).first().click();
    await page.getByLabel('Número del código de barras').fill(SALE_PRODUCT.barcode);
    await page.getByRole('button', { name: 'Agregar producto' }).click();
    await expect(page.locator('.scanner__card')).toContainText(SALE_PRODUCT.name);
    await page.getByRole('link', { name: 'Ver carrito' }).click();
    await page.getByRole('button', { name: /^Pagar \$/ }).click();
    await page.getByLabel('Tu número celular').fill(BUYER_PHONE);
    await page.getByRole('button', { name: /^Pagar \$.* con CoDi$/ }).click();
    // Demo mode: answer for the bank. The confirmation arrives over SSE.
    await page.getByRole('button', { name: 'Aprobar pago' }).click();
    await expect(page).toHaveURL(/\/comprobante$/, { timeout: 5_000 });

    // The seller sees the sale in the store's dashboard, without an operator's help.
    await signOut(page);
    await signInMerchant(page, email);
    await page.goto('/panel');
    await expect(page.getByRole('heading', { level: 1, name: 'Cómo va tu tienda' })).toBeVisible();
    await expect(page.locator('.merchant-metrics__store')).toHaveText(renamedStore);
    const sales = page.locator('.merchant-metrics__sales');
    await expect(sales).toContainText('1 compra');
    await expect(page.locator('.merchant-metrics__amount')).not.toHaveText('$0.00');
  });

  await test.step('archive the store and close its entry QR', async () => {
    await page.goto('/alta');
    const stores = page.getByRole('region', { name: 'Tus tiendas' });
    await stores.getByRole('button', { name: `Archivar ${renamedStore}` }).click();
    const archive = page.getByRole('dialog', { name: `¿Archivar ${renamedStore}?` });
    await expect(archive.getByRole('button', { name: 'Cancelar' })).toBeFocused();
    await archive.getByRole('button', { name: 'Archivar tienda' }).click();
    await expect(archive).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Ya no aparece en Al Tiro' })).toHaveText(
      `Archivaste ${renamedStore}. Ya no aparece en Al Tiro.`,
    );
    expect(await directoryCodes(page.request)).not.toContain(entryCode);

    // The printed QR now opens nothing for a shopper.
    await signOut(page);
    await signInBuyer(page);
    await page.goto(`/s/${entryCode}`);
    await expect(page.getByRole('heading', { level: 1, name: 'No encontramos esta tienda' })).toBeVisible();
  });
});
