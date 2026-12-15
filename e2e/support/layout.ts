import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Layout checks shared by the tablet and desktop specs (`e2e/desktop/`, #367). They only assert
 * what every screen promises from 48rem up; each screen's own spec adds its layout.
 */

/**
 * The page never scrolls sideways (1 px of rounding allowed).
 *
 * Measured against `document.documentElement.clientWidth`, not `window.innerWidth`: on a mobile
 * emulation at 200 % text the layout viewport can grow to the overflowing content width, so
 * `scrollWidth - innerWidth` reads 0 while the page is actually wider than the phone (#418).
 */
export const expectNoHorizontalOverflow = async (page: Page): Promise<void> => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'horizontal overflow in px (scrollWidth − clientWidth)').toBeLessThanOrEqual(1);
};

/** The element's box, in CSS px. Throws instead of guessing when the element has no layout box. */
export const box = async (locator: Locator) => {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error('element has no layout box');
  return rect;
};

/** The page's viewport size (every project sets one). */
export const viewport = (page: Page) => {
  const size = page.viewportSize();
  if (!size) throw new Error('the project sets no viewport');
  return size;
};

/** The element is fully inside the first viewport (visible without scrolling). */
export const expectAboveTheFold = async (page: Page, locator: Locator): Promise<void> => {
  const rect = await box(locator);
  const { height } = viewport(page);
  expect(rect.y + rect.height, 'bottom edge inside the first viewport').toBeLessThanOrEqual(height);
};

/** The element is in the normal flow: not fixed or absolutely positioned over the content. */
export const expectInFlow = async (locator: Locator): Promise<void> => {
  const position = await locator.evaluate((node) => getComputedStyle(node).position);
  expect(position, 'the element is in flow, not an overlay').toBe('static');
};

/**
 * The two boxes share at least one pixel. Both must have a layout box: a target that is missing
 * or hidden is a failure, never a vacuous pass (review M2, #398).
 */
export const intersects = async (a: Locator, b: Locator): Promise<boolean> => {
  const [first, second] = await Promise.all([box(a), box(b)]);
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
};

/**
 * Neither box covers the other: the notice never sits over the title, a total or an action. Both
 * elements must be visible and have a layout box, so a missing target fails instead of passing.
 */
export const expectNoIntersection = async (
  a: Locator,
  b: Locator,
  message = 'the two boxes must not overlap',
): Promise<void> => {
  await expect(a, message).toBeVisible();
  await expect(b, message).toBeVisible();
  expect(await intersects(a, b), message).toBe(false);
};
