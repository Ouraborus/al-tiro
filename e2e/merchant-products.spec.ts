import { expect, test } from '@playwright/test';
import { createStore, signInMerchant, signUpMerchant, uniqueSuffix } from './support/merchant';
import { enterStore, signInBuyer, signOut } from './support/roles';

const PRODUCT = { barcode: '96385074', name: 'Pan de caja grande', price: '42.50' };
const RENAMED = 'Pan de caja integral';

/**
 * The seller loads one product from the shelf (#334): open the catalog from `/panel`, type the
 * barcode (the manual path, which needs no camera in CI), label it with the real name and price,
 * and the shopper scans it at that price in the same store.
 */
test('a seller loads a product by barcode and a shopper scans it at that price', async ({ page }) => {
  const email = `productos-${uniqueSuffix()}@ejemplo.mx`;
  await signUpMerchant(page, email);
  const entryCode = await createStore(page, `Abarrotes Productos ${uniqueSuffix()}`);

  // `/panel` offers the catalog of the store it is showing.
  await page.goto('/panel');
  const products = page.getByRole('link', { name: 'Productos' });
  await expect(products).toBeVisible();
  await products.click();
  await expect(page).toHaveURL(/\/panel\/productos\?tienda=[\w-]+$/);
  const productsUrl = page.url();
  await expect(page.getByRole('heading', { level: 1, name: 'Productos de tu tienda' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Escanear producto' })).toBeVisible();

  // Manual entry: the camera-free path that also works when permission is denied.
  await page.getByRole('button', { name: 'Escribir código' }).click();
  const manual = page.getByRole('dialog', { name: 'Escribe el código' });
  await expect(manual).toBeVisible();
  await page.getByLabel('Código de barras').fill(PRODUCT.barcode);
  await page.getByRole('button', { name: 'Buscar producto' }).click();

  const sheet = page.getByRole('dialog', { name: 'Producto nuevo' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel('Nombre del producto')).toBeFocused();
  await sheet.getByLabel('Nombre del producto').fill(PRODUCT.name);
  await sheet.getByLabel('Precio').fill(PRODUCT.price.replace('.', ','));
  await sheet.getByRole('button', { name: 'Agregar producto' }).click();

  // Confirmed by a toast, announced to assistive tech, and listed as loaded today.
  await expect(page.getByText(`Listo: ${PRODUCT.name} a $${PRODUCT.price}`)).toBeVisible();
  const recent = page.locator('.merchant-products__recent-row', { hasText: PRODUCT.name });
  await expect(recent).toHaveCount(1);
  // The store may start with a copied catalog, so the row is found by its name, not by position.
  const catalogRow = page.locator('.merchant-products__list-row', { hasText: PRODUCT.name });
  await expect(catalogRow).toHaveCount(1);

  // Reprice it without duplicating it: tapping the row opens the edit sheet prefilled.
  await recent.click();
  const edit = page.getByRole('dialog', { name: 'Ya está en tu tienda' });
  await expect(edit.getByLabel('Precio')).toHaveValue(PRODUCT.price);
  await edit.getByLabel('Precio').fill('45,90');
  await edit.getByRole('button', { name: 'Guardar precio' }).click();
  await expect(page.getByText(`Listo: ${PRODUCT.name} a $45.90`)).toBeVisible();
  await expect(catalogRow).toHaveCount(1);

  // The shopper enters the same store and scans the code: it is sold at the new price.
  await signOut(page);
  await signInBuyer(page);
  await enterStore(page, entryCode);
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  await page.getByLabel('Número del código de barras').fill(PRODUCT.barcode);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await expect(page.locator('.scanner__card')).toContainText(PRODUCT.name);
  await expect(page.locator('.scanner__card')).toContainText('$45.90');

  // Back as the seller: rename the product, then remove it last so the shopper already bought.
  await signOut(page);
  await signInMerchant(page, email);
  await page.goto(productsUrl);
  await expect(page.getByRole('heading', { level: 1, name: 'Productos de tu tienda' })).toBeVisible();

  const listedRow = page.locator('.merchant-products__list-row', { hasText: PRODUCT.name });
  await expect(listedRow).toHaveCount(1);
  await listedRow.click();
  const rename = page.getByRole('dialog', { name: 'Ya está en tu tienda' });
  await expect(rename.getByLabel('Nombre del producto')).toHaveValue(PRODUCT.name);
  await rename.getByLabel('Nombre del producto').fill(RENAMED);
  await rename.getByRole('button', { name: 'Guardar precio' }).click();
  await expect(page.getByText(`Listo: ${RENAMED} a $45.90`)).toBeVisible();
  const renamedRow = page.locator('.merchant-products__list-row', { hasText: RENAMED });
  await expect(renamedRow).toHaveCount(1);
  await expect(page.locator('.merchant-products__list-row', { hasText: PRODUCT.name })).toHaveCount(0);

  // Removing asks first: the confirmation names the product and keeps past sales untouched.
  await renamedRow.click();
  const removeEdit = page.getByRole('dialog', { name: 'Ya está en tu tienda' });
  await removeEdit.getByRole('button', { name: 'Quitar del catálogo' }).click();
  const confirm = page.getByRole('dialog', { name: `¿Quitar ${RENAMED} del catálogo?` });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(
    'Ya no se podrá escanear en tu tienda. Las compras pasadas no cambian.',
  );
  await confirm.getByRole('button', { name: 'Quitar del catálogo' }).click();
  await expect(page.getByText(`Quitaste ${RENAMED} del catálogo`)).toBeVisible();
  await expect(page.locator('.merchant-products__list-row', { hasText: RENAMED })).toHaveCount(0);
});
