import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from '../support/axe';
import {
  GUIDE_CODES,
  expectGuideCatalog,
  guideHeading,
  guideSection,
  heroGuideLink,
} from '../support/landing-guide';
import { box, expectAboveTheFold, expectNoHorizontalOverflow, viewport } from '../support/layout';

/**
 * The landing "Guía de pruebas" at tablet and desktop (#418). The phone keeps the catalog as
 * cards and hides the inline barcodes (the printable sheet covers them); from 48 rem the catalog
 * becomes a real six-column table and the 19 inline EAN-13 barcodes show so a laptop screen can be
 * scanned by a phone. The section still lives in the landing column: no page scrolls sideways and
 * the in-page anchor keeps the same rendered landing mounted.
 */

/** Every width the responsive foundation promises, not only the two project viewports (#367). */
const WIDTHS = [768, 834, 1024, 1280, 1440] as const;

const heightFor = (width: number): number => (width >= 1024 ? 800 : 1194);

const HERO_TITLE = 'Escanea, paga con CoDi y sal sin hacer fila';

test('the landing guide renders and keeps the catalog table usable at tablet and desktop (#418)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: HERO_TITLE })).toBeVisible();
  await expect(guideHeading(page)).toBeVisible();
  const section = guideSection(page);
  await expect(section).toBeVisible();

  // The quiet third hero action is on screen next to the demo door at both wide viewports.
  const heroLink = heroGuideLink(page);
  await expect(heroLink).toBeVisible();
  await expectAboveTheFold(page, heroLink);
  await expect(heroLink).toHaveText('Guía de pruebas');
  await expect(heroLink).toHaveAttribute('href', '#pruebas');
  await expect(heroLink).toHaveAttribute('data-router', 'off');

  // The catalog, the help blocks and the six paths render as they do on the phone.
  await expectGuideCatalog(page);
  await expect(section.locator('.landing__guide-needs')).toBeVisible();
  await expect(section.locator('.landing__guide-trouble')).toBeVisible();
  await expect(section.locator('nav.landing__guide-nav').getByRole('link')).toHaveCount(4);
  await expect(section.locator('details.landing__guide-path')).toHaveCount(6);
  await expect(section.locator('details#camino-1')).toHaveAttribute('open', '');

  // From 48 rem the inline EAN-13 barcodes are visible: a laptop screen can be scanned by a phone.
  const barcodes = section.locator('svg.landing__guide-barcode');
  await expect(barcodes).toHaveCount(GUIDE_CODES.length);
  await expect(barcodes.first()).toBeVisible();
  await expect(section.locator('svg.landing__guide-barcode[data-code="7509990000012"]')).toBeVisible();
  await expect(section.locator('svg.landing__guide-barcode[data-code="2000042005009"]')).toBeVisible();

  // The table fits the reading column at this viewport, keeps all six columns and does not scroll.
  const table = section.locator('table.landing__guide-table');
  const { width } = viewport(page);
  const tableBox = await box(table);
  expect(tableBox.x, 'table starts inside the viewport').toBeGreaterThanOrEqual(-1);
  expect(tableBox.x + tableBox.width, 'table ends inside the viewport').toBeLessThanOrEqual(width + 1);
  expect(
    await table.evaluate((node) => node.scrollWidth - node.clientWidth),
    'no clipped columns inside the table',
  ).toBeLessThanOrEqual(1);
  await expectNoHorizontalOverflow(page);

  // A copy control keeps its 44 px target on wide screens too.
  const copyButton = section.getByRole('button', {
    name: 'Copiar el código 7509990000012',
    exact: true,
  });
  await expect(copyButton).toBeVisible();
  expect((await box(copyButton)).height, 'copy target height').toBeGreaterThanOrEqual(44);

  // Axe on the wide layout too: the real table and the visible barcodes are clean under WCAG 2.2 AA.
  await expectNoAxeViolations(page, '#pruebas');

  // Every promised width from 768 to 1440: the table fits and the page never scrolls sideways.
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: heightFor(width) });
    await expectNoHorizontalOverflow(page);
    const rendered = await page.evaluate(() => document.documentElement.clientWidth);
    const wideBox = await box(table);
    expect(wideBox.x, `${width} px: table starts inside the viewport`).toBeGreaterThanOrEqual(-1);
    expect(wideBox.x + wideBox.width, `${width} px: table ends inside the viewport`).toBeLessThanOrEqual(
      rendered + 1,
    );
    expect(
      await table.evaluate((node) => node.scrollWidth - node.clientWidth),
      `${width} px: no clipped columns`,
    ).toBeLessThanOrEqual(1);
  }
});

test('the hero guide link, the in-page index and a direct /#pruebas URL reveal the guide (#418)', async ({
  page,
}) => {
  // Direct arrival on a fresh document: the landing paints asynchronously, then scrolls the
  // section into view and focuses its heading.
  await page.goto('/#pruebas');
  await expect(guideHeading(page)).toBeVisible();
  await expect(page).toHaveURL(/#pruebas$/);
  await expect(guideHeading(page)).toBeFocused();
  await expect(guideHeading(page)).toBeInViewport();
  await expect(guideSection(page)).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY), 'the page scrolled down to the guide').toBeGreaterThan(0);

  // Back at the top of the landing, the hero link scrolls to the guide without re-rendering it: a
  // marker on the rendered landing survives only if the same <at-landing> stayed mounted.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: HERO_TITLE })).toBeVisible();
  await expect(guideHeading(page)).toBeVisible();
  await page.evaluate(() => {
    const landing = document.querySelector('.landing');
    if (!landing) throw new Error('the landing is not rendered');
    landing.setAttribute('data-e2e-marker', 'same-render');
  });
  await heroGuideLink(page).click();
  await expect(page).toHaveURL(/#pruebas$/);
  await expect(guideHeading(page)).toBeInViewport();
  await expect(guideSection(page)).toBeInViewport();
  await expect(page.locator('.landing')).toHaveAttribute('data-e2e-marker', 'same-render');
  expect(await page.evaluate(() => window.scrollY), 'the page scrolled down to the guide').toBeGreaterThan(0);

  // The in-page index jumps to the catalog block on the same rendered landing.
  const catalogLink = guideSection(page)
    .locator('nav.landing__guide-nav')
    .getByRole('link', { name: 'Catálogo', exact: true });
  await catalogLink.click();
  await expect(page).toHaveURL(/#catalogo-de-prueba$/);
  const catalogBlock = guideSection(page).locator('#catalogo-de-prueba');
  await expect(catalogBlock).toBeInViewport();
  const rect = await box(catalogBlock);
  expect(rect.y, 'the catalog block aligned under the top edge').toBeGreaterThanOrEqual(-1);
  expect(rect.y, 'the catalog block scrolled into view').toBeLessThanOrEqual(80);
  await expect(page.locator('.landing')).toHaveAttribute('data-e2e-marker', 'same-render');
});
