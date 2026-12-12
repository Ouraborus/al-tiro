import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Layout checks shared by the tablet and desktop specs (`e2e/desktop/`, #367). They only assert
 * what every screen promises from 48rem up; each screen's own spec adds its layout.
 */

/** The page never scrolls sideways (1 px of rounding allowed). */
export const expectNoHorizontalOverflow = async (page: Page): Promise<void> => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(1);
};

/** The element's box, in CSS px. */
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

/** The two boxes share at least one pixel. */
export const intersects = async (a: Locator, b: Locator): Promise<boolean> => {
  const [first, second] = await Promise.all([a.boundingBox(), b.boundingBox()]);
  if (!first || !second) return false;
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
};

/** Neither box covers the other: the notice never sits over the title, a total or an action. */
export const expectNoIntersection = async (
  a: Locator,
  b: Locator,
  message = 'the two boxes must not overlap',
): Promise<void> => {
  expect(await intersects(a, b), message).toBe(false);
};

/**
 * Collapses the demo-mode notice when the screen shows it (#398). The notice is in flow, so it
 * adds height to the band; a spec that measures the screen's own layout folds it first, then
 * asserts the screen's promise instead of the demo-only banner's. It stays collapsed for the
 * browsing session, so no later assertion in the same test sees the expanded card again.
 */
export const collapseDemoNotice = async (page: Page): Promise<void> => {
  const notice = page.locator('at-demo-notice');
  // The audience signal may still be on its way on a just-navigated screen: give it a moment.
  await notice.waitFor({ state: 'visible', timeout: 2_000 }).catch(() => undefined);
  if (!(await notice.isVisible())) return;
  const collapse = notice.getByRole('button', { name: 'Ocultar el aviso' });
  if (!(await collapse.isVisible())) return;
  await collapse.click();
  await expect(notice.locator('.at-demo-notice__strip')).toBeVisible();
};
