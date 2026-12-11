import { expect, test, type APIRequestContext } from '@playwright/test';
import { createStore, signUpMerchant, uniqueSuffix } from './support/merchant';
import { signInAdmin, signInBuyer, signOut } from './support/roles';

/**
 * A seller manages their own stores from /alta (#385): renames one and archives another, which
 * leaves the directory and whose entry QR stops opening it. The platform admin archives a test
 * store for support from /admin, with a reason.
 */

const directoryCodes = async (request: APIRequestContext): Promise<string[]> => {
  const response = await request.get('/v1/stores/directory');
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { stores: { entryCode: string }[] };
  return body.stores.map((store) => store.entryCode);
};

test('a seller renames a store and archives another from /alta', async ({ page }) => {
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `tiendas-${suffix}@ejemplo.mx`);
  const keepCode = await createStore(page, `Kati ${suffix}`, 'CDMX');
  await page.goto('/alta');
  const archiveCode = await createStore(page, `Tienda Kati CDMX ${suffix}`, 'CDMX');
  await page.goto('/alta');

  const stores = page.getByRole('region', { name: 'Tus tiendas' });
  await expect(stores.locator('.onboarding__store')).toHaveCount(2);

  // Rename: the sheet starts with the current name; the entry code does not change.
  await stores.getByRole('button', { name: `Editar Kati ${suffix}` }).click();
  const edit = page.getByRole('dialog', { name: 'Editar tienda' });
  await expect(edit.getByLabel('Nombre de la tienda')).toHaveValue(`Kati ${suffix}`);
  await edit.getByLabel('Nombre de la tienda').fill(`Tienda de Katia ${suffix}`);
  await edit.getByLabel('Sucursal (opcional)').fill('');
  await edit.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(edit).toBeHidden();
  await expect(stores.getByRole('heading', { level: 3, name: `Tienda de Katia ${suffix}` })).toBeVisible();
  expect(await directoryCodes(page.request)).toContain(keepCode);

  // Archive the duplicate: the confirmation starts on the safe action.
  await stores.getByRole('button', { name: `Archivar Tienda Kati CDMX ${suffix}` }).click();
  const archive = page.getByRole('dialog', { name: `¿Archivar Tienda Kati CDMX ${suffix}?` });
  await expect(archive.getByRole('button', { name: 'Cancelar' })).toBeFocused();
  await archive.getByLabel('Motivo (opcional)').fill('Era un duplicado');
  await archive.getByRole('button', { name: 'Archivar tienda' }).click();
  await expect(archive).toBeHidden();
  await expect(stores.locator('.onboarding__store')).toHaveCount(1);
  await expect(page.getByRole('status').filter({ hasText: 'Ya no aparece en Al Tiro' })).toHaveText(
    `Archivaste Tienda Kati CDMX ${suffix}. Ya no aparece en Al Tiro.`,
  );

  const codes = await directoryCodes(page.request);
  expect(codes).not.toContain(archiveCode);
  expect(codes).toContain(keepCode);

  // The archived store's printed QR opens nothing.
  await signOut(page);
  await signInBuyer(page);
  await page.goto(`/s/${archiveCode}`);
  await expect(page.getByRole('heading', { level: 1, name: 'No encontramos esta tienda' })).toBeVisible();
});

test('the admin archives a test store with a reason from /admin', async ({ page }) => {
  const suffix = uniqueSuffix();
  await signUpMerchant(page, `prueba-${suffix}@ejemplo.mx`);
  const code = await createStore(page, `Tienda de prueba ${suffix}`, null);
  await signOut(page);

  await signInAdmin(page);
  await page.goto('/admin');
  const card = page.locator('.admin__store', { hasText: `Tienda de prueba ${suffix}` });
  await card.getByRole('button', { name: `Archivar Tienda de prueba ${suffix}` }).click();
  const sheet = page.getByRole('dialog', { name: `¿Archivar Tienda de prueba ${suffix}?` });
  await sheet.getByRole('button', { name: 'Archivar tienda' }).click();
  await expect(sheet.getByText('Escribe el motivo, de 3 a 200 caracteres.')).toBeVisible();
  await sheet.getByLabel('Motivo').fill('Tienda de prueba del equipo');
  await sheet.getByRole('button', { name: 'Archivar tienda' }).click();
  await expect(sheet).toBeHidden();

  const archivedCard = page.locator('.admin__store', { hasText: `Tienda de prueba ${suffix}` });
  await expect(archivedCard.getByText('Archivada', { exact: true })).toBeVisible();
  await expect(archivedCard.getByRole('button', { name: /Archivar/ })).toHaveCount(0);
  expect(await directoryCodes(page.request)).not.toContain(code);
});
