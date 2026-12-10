import { expect, test } from '@playwright/test';
import { uniqueSuffix } from './support/merchant';
import { signInAs, signOut } from './support/roles';

/**
 * #338: the seller's staff screen (`/alta/equipo`). The demo seller creates a reviewer with a
 * temporary password for the demo store, signs out, and the person hired signs in for the first
 * time: the one login (ADR-0020) reads their new role and opens the staff verification screen.
 *
 * The reviewer's password is not the published demo one, so this journey proves the temporary
 * password the seller typed actually creates the account. The demo accounts and the fake adapters
 * come from the API the Playwright webServer starts (`ADAPTERS=fake`).
 */
test('a seller adds a reviewer who then signs in to the staff screen of the demo store', async ({ page }) => {
  const suffix = uniqueSuffix();
  const reviewerName = `Revisor E2E ${suffix}`;
  const reviewerEmail = `revisor-${suffix}@ejemplo.mx`;
  const temporaryPassword = 'clave temporal e2e';

  await signInAs(page, 'demo@al-tiro.mx', 'seller');
  await page.goto('/alta/equipo');
  await expect(page.getByRole('heading', { level: 1, name: 'Tu equipo' })).toBeVisible();

  await page.getByRole('button', { name: 'Agregar revisor' }).click();
  const sheet = page.getByRole('dialog', { name: 'Agregar revisor' });
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('Nombre').fill(reviewerName);
  await sheet.getByLabel('Correo electrónico').fill(reviewerEmail);
  await sheet.getByLabel('Contraseña temporal').fill(temporaryPassword);
  // The demo seller has exactly one store, so it is preselected.
  await sheet.getByRole('checkbox', { name: /Súper Al Tiro Demo/ }).check();
  await sheet.getByRole('button', { name: 'Crear revisor' }).click();

  // The credential is shown exactly once, and only the email is offered for copying.
  await expect(
    page.getByText(
      'Comparte este correo y la contraseña temporal con tu revisor. Inicia sesión en /entrar.',
      {
        exact: false,
      },
    ),
  ).toBeVisible();
  // The same email also appears in the list row; scope the assertion to the one-time notice.
  const notice = page.getByRole('region', { name: 'Comparte estos datos con tu revisor' });
  await expect(notice.getByText(reviewerEmail, { exact: true })).toBeVisible();
  await expect(page.getByText(temporaryPassword)).toHaveCount(0);

  // Screenshot artifacts for the PR: the reference viewport first, then desktop.
  // The polite live region also announces the name; scope it to the rendered row.
  await expect(page.locator('.merchant-staff__name').filter({ hasText: reviewerName })).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/merchant-staff.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: 'docs/screenshots/merchant-staff-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 360, height: 780 });

  // The seller leaves the phone: the reviewer signs in with the temporary password they got.
  await signOut(page);
  await page.goto('/entrar');
  await page.getByLabel('Correo electrónico').fill(reviewerEmail);
  await page.getByLabel('Contraseña', { exact: true }).fill(temporaryPassword);
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page).toHaveURL(/\/staff$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Verificas en Súper Al Tiro Demo' }),
  ).toBeFocused();
});

/**
 * The role guard is part of the app shell: a buyer who types the address is sent to their own
 * home instead of a screen their role cannot use (ADR-0020).
 */
test('a buyer opening the staff screen is sent to their home', async ({ page }) => {
  await signInAs(page, 'comprador@al-tiro.mx', 'buyer');
  await page.goto('/alta/equipo');
  await expect(page).toHaveURL(/\/tiendas$/);
});
