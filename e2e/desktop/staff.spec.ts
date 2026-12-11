import { expect, test, type Page } from '@playwright/test';
import { signInReviewer, signInSeller } from '../support/roles';
import { box, expectAboveTheFold, expectNoHorizontalOverflow, viewport } from '../support/layout';

/**
 * Exit verification on an iPad at the counter and on a laptop (#373): the staff home starts at
 * the top instead of hugging the bottom of a tall screen, desktop shows the recent differences
 * beside the verify action, and the camera is a contained frame, not a slab of the window.
 */

/** A blank canvas stands in for the camera, so the scanning stage renders without a device. */
const blankCamera = (page: Page) =>
  page.addInitScript(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const stream = canvas.captureStream(5);
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => Promise.resolve(stream);
  });

test('the staff home starts at the top and puts the differences beside the action on desktop', async ({
  page,
}) => {
  await signInReviewer(page);
  await page.goto('/staff');
  const action = page.getByRole('link', { name: /Verificar comprobante/ });
  await expect(action).toBeVisible();
  await expectAboveTheFold(page, action);

  const band = await box(page.locator('.staff-shell__band'));
  const actionBox = await box(action);
  expect(actionBox.y - (band.y + band.height), 'no gap under the band').toBeLessThanOrEqual(64);

  const differences = await box(page.locator('.staff-shell__differences'));
  if (viewport(page).width >= 1024) {
    expect(differences.x).toBeGreaterThan(actionBox.x + actionBox.width);
  } else {
    expect(differences.y).toBeGreaterThan(actionBox.y);
  }
  await expectNoHorizontalOverflow(page);
});

test('the camera is a contained frame in the centred column', async ({ page }) => {
  await blankCamera(page);
  // The seller verifies too; using it here keeps this test off the reviewer session the other
  // test (and the other project) holds at the same time.
  await signInSeller(page);
  await page.goto('/staff');
  await page.getByRole('link', { name: /Verificar comprobante/ }).click();
  await expect(page).toHaveURL(/\/staff\/verificar$/);
  const stage = page.locator('.staff-verify__stage');
  await expect(stage).toBeVisible();
  const rect = await box(stage);
  const size = viewport(page);
  expect(rect.width).toBeLessThanOrEqual(40 * 16 + 1);
  expect(rect.height).toBeLessThanOrEqual(size.height * 0.7 + 1);
  expect(Math.abs(rect.x + rect.width / 2 - size.width / 2), 'centred').toBeLessThanOrEqual(2);
  await expectNoHorizontalOverflow(page);
});
