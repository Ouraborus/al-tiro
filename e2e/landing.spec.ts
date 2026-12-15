import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './support/axe';
import {
  GUIDE_CODES,
  GUIDE_NEEDS_TITLE,
  GUIDE_PATHS,
  GUIDE_TROUBLE_TITLE,
  SHEET_HREF,
  expectGuideCatalog,
  guideHeading,
  guideSection,
  heroGuideLink,
} from './support/landing-guide';
import { box, expectAboveTheFold, expectNoHorizontalOverflow, viewport } from './support/layout';
import { signInBuyer } from './support/roles';

/**
 * The public presentation page at `/` (#362): what Al Tiro is, the demo accounts for the judges
 * and the two hero actions into the platform: "Probar la demo" (#399), which opens the one login
 * with the four published accounts visible, and the role-aware "Inicio". The buyer home moved to
 * `/tiendas`, so every sign-in and menu link that meant "home" lands there now.
 *
 * The test API runs without `MEDIA_PATH`, exactly like a deployment with no media: the videos
 * section must be absent, not an empty player. Media itself is covered by the API tests, which
 * use a temporary directory with tiny fixture files. The video-present case below stubs the
 * endpoint so the landing can be tested without committing a video to the repository.
 */
test('a visitor understands Al Tiro and reaches the login in one tap', async ({ page }) => {
  // The sections below the fold reveal with scroll-driven animations; capture the full-page
  // screenshots with reduced motion so every section (including "El mercado") is visible in the
  // artifact instead of sitting at the animation's initial opacity.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');

  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();
  await expect(
    page.getByText(
      'Tu teléfono es la caja. Pagas desde tu banco y el dinero llega directo a la cuenta de la tienda.',
    ),
  ).toBeVisible();

  // The hero's primary action is "Probar la demo" (#399): a 56 px pill, visible without scrolling
  // at 360×780, and it opens the login with the demo accounts expanded.
  const hero = page.locator('.landing__hero-copy');
  const demo = hero.getByRole('link', { name: 'Probar la demo' });
  await expect(demo).toBeVisible();
  await expectAboveTheFold(page, demo);
  await expect(demo).toHaveAttribute('href', '/entrar?cuentas=abiertas');
  expect((await demo.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  // "Inicio" stays next to it in the hero, and the band's top row keeps its own way in.
  const inicio = hero.getByRole('link', { name: 'Inicio' });
  await expectAboveTheFold(page, inicio);
  await expect(inicio).toHaveAttribute('href', '/entrar');
  await expect(page.locator('.landing__top').getByRole('link', { name: 'Inicio' })).toHaveAttribute(
    'href',
    '/entrar',
  );

  // The quiet third hero action (#418) opens the judges' guide further down the same page. It is
  // one tap away without scrolling, and the router must leave the page alone (native hash).
  const guideLink = heroGuideLink(page);
  await expect(guideLink).toBeVisible();
  await expectAboveTheFold(page, guideLink);
  await expect(guideLink).toHaveText('Guía de pruebas');
  await expect(guideLink).toHaveAttribute('href', '#pruebas');
  await expect(guideLink).toHaveAttribute('data-router', 'off');
  expect((await box(guideLink)).height, 'the guide link keeps a 44 px touch target').toBeGreaterThanOrEqual(
    44,
  );
  // The three hero actions in order: the demo door, the way in and the guide.
  expect(await page.locator('.landing__hero-actions > a').allTextContents()).toEqual([
    'Probar la demo',
    'Inicio',
    'Guía de pruebas',
  ]);

  // The paid moment loops on its stage: muted, decorative, with a poster of the same frame.
  const loop = page.locator('.landing__loop');
  await expect(loop).toHaveAttribute('poster', '/landing/celebrate-poster.webp');
  await expect(loop).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('.landing__step-art')).toHaveCount(3);

  // The four demo accounts and the shared password are published for the judges. Scoped to the
  // demo card: the guide (#418) quotes the reviewer and admin emails again in its paths.
  const demoCard = page.locator('.landing__demo');
  await expect(demoCard.getByText('comprador@al-tiro.mx')).toBeVisible();
  await expect(demoCard.getByText('demo@al-tiro.mx')).toBeVisible();
  await expect(demoCard.getByText('revisor@al-tiro.mx')).toBeVisible();
  await expect(demoCard.getByText('admin@al-tiro.mx')).toBeVisible();
  await expect(demoCard.getByText('al-tiro-demo')).toBeVisible();

  // No media configured on this deployment: the section is not rendered at all.
  await expect(page.locator('.landing__videos-section')).toHaveCount(0);

  await page.screenshot({ path: 'docs/screenshots/landing.png', fullPage: true, scale: 'css' });

  // The demo action lands on the login with the four accounts open, in the page flow.
  await demo.click();
  await expect(page).toHaveURL(/\/entrar\?cuentas=abiertas$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();
  const accountsCard = page.locator('at-demo-accounts .at-demo-accounts__card');
  await expect(accountsCard).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Comprador: comprador@al-tiro.mx. Llenar el acceso con esta cuenta' }),
  ).toBeVisible();
  await expect(page.locator('at-demo-accounts .at-demo-accounts__chip')).toBeHidden();

  // The address is a normal history entry: back returns to the presentation, and the plain
  // "Inicio" still lands on the login without the flag.
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await hero.getByRole('link', { name: 'Inicio' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entra a Al Tiro' })).toBeVisible();

  // Desktop: the same page, two columns from 900 px.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();
  await expect(page.locator('.landing__stage')).toBeInViewport();
  await expectAboveTheFold(page, hero.getByRole('link', { name: 'Probar la demo' }));
  await page.screenshot({ path: 'docs/screenshots/landing-desktop.png', fullPage: true, scale: 'css' });
});

test('the videos section lists the manifest entry when the deployment has media (#362)', async ({ page }) => {
  await page.route('**/v1/landing/videos', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          title: 'Así funciona Al Tiro',
          src: '/media/landing/al-tiro.mp4',
          poster: '/media/landing/al-tiro.jpg',
          captions: '/media/landing/al-tiro.es.vtt',
        },
      ]),
    }),
  );

  await page.goto('/');

  const section = page.locator('.landing__videos-section');
  await expect(section).toBeVisible();
  await expect(section.getByRole('heading', { level: 2, name: 'Míralo en acción' })).toBeVisible();
  await expect(section.locator('.landing__video-title')).toHaveText('Así funciona Al Tiro');

  // The listed entry is the final video, with its poster and caption track, behind the play facade.
  const player = section.locator('video.landing__video-player');
  await expect(player).toHaveCount(1);
  await expect(player.locator('source')).toHaveAttribute('src', '/media/landing/al-tiro.mp4');
  await expect(player).toHaveAttribute('poster', '/media/landing/al-tiro.jpg');
  await expect(player.locator('track')).toHaveAttribute('src', '/media/landing/al-tiro.es.vtt');
  await expect(section.getByRole('button', { name: 'Reproducir: Así funciona Al Tiro' })).toBeVisible();
});

test('the landing keeps its hero actions inside the column at 200 % text (#399)', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });

  // All three actions stay visible and wrap inside their column instead of scrolling the page.
  const hero = page.locator('.landing__hero-copy');
  await expect(hero.getByRole('link', { name: 'Probar la demo' })).toBeVisible();
  await expect(hero.getByRole('link', { name: 'Inicio' })).toBeVisible();
  await expect(hero.getByRole('link', { name: 'Guía de pruebas' })).toBeVisible();

  // The guide is part of the same document: at 200 % its open paths, table, notes and copy
  // control stay inside the page, with no sideways scroll.
  const section = guideSection(page);
  await expect(guideHeading(page)).toBeVisible();
  await section.locator('details.landing__guide-path').evaluateAll((paths) => {
    for (const path of paths) (path as HTMLDetailsElement).open = true;
  });
  await expect(section.locator('.landing__guide-action').first()).toBeVisible();
  await expect(section.locator('at-copy-value[value="7509990000012"]')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

/**
 * "Guía de pruebas" (#418): the judges' map on the public landing. These tests cover what the
 * section promises a visitor: every path and catalog code renders, the hero link and the in-page
 * index scroll natively without resetting the landing, a direct `/#pruebas` arrival lands on the
 * guide, a code copies, the printable sheet works, the section has no axe violations and it
 * respects reduced motion.
 */

test('the guide fits the phone column at 200 % text on 320 px and 360 px phones (#418)', async ({ page }) => {
  // The guide's own content must fit a 320 px / 360 px column when the OS text scale doubles the
  // root font size: long barcode strings wrap, the table stays inside its card and every path
  // (open, with actions and "Debes ver") stays inside the section. The rest of the landing has a
  // pre-existing 200 % overflow tracked separately; this assertion is scoped to `#pruebas`.
  for (const width of [320, 360] as const) {
    await page.setViewportSize({ width, height: 780 });
    await page.goto('/');
    await expect(guideHeading(page)).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
    });
    await guideSection(page)
      .locator('details.landing__guide-path')
      .evaluateAll((paths) => {
        for (const path of paths) (path as HTMLDetailsElement).open = true;
      });
    await expect(guideSection(page).locator('.landing__guide-action').first()).toBeVisible();

    const overflow = await page.evaluate(() => {
      const column = document.documentElement.clientWidth;
      const nodes = [
        document.getElementById('pruebas'),
        ...document.querySelectorAll(
          '#pruebas .landing__guide-block, #pruebas table, #pruebas details.landing__guide-path, #pruebas .landing__guide-path-body, #pruebas .landing__guide-row, #pruebas .landing__guide-trouble-row',
        ),
      ].filter((node): node is HTMLElement => node !== null);
      const offenders = nodes
        .map((node) => {
          const rect = node.getBoundingClientRect();
          const name = `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ''}.${node.className}`;
          return {
            name,
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            scrollWidth: node.scrollWidth,
            clientWidth: node.clientWidth,
          };
        })
        .filter(
          (node) => node.left < -1 || node.right > column + 1 || node.scrollWidth > node.clientWidth + 1,
        );
      return { column, offenders };
    });
    expect(overflow.offenders, `${width} px at 200 % text: guide content outside the column`).toEqual([]);
    // With the guide open the whole landing still fits the phone: no root-level sideways scroll.
    await expectNoHorizontalOverflow(page);
  }
});

test('the guide lists the six paths, the catalog and the help blocks (#418)', async ({ page }) => {
  await page.goto('/');
  const section = guideSection(page);
  await expect(section).toBeVisible();
  await expect(section).toHaveAttribute('aria-labelledby', 'landing-guide-title');
  await expect(guideHeading(page)).toHaveText('Guía de pruebas');

  // The in-page index: four native anchors to the four blocks, never router paths.
  const nav = section.locator('nav.landing__guide-nav');
  await expect(nav).toHaveAttribute('aria-label', 'En esta guía');
  await expect(nav.getByRole('link')).toHaveCount(4);
  for (const [id, label] of [
    ['que-necesitas', 'Qué necesitas'],
    ['catalogo-de-prueba', 'Catálogo'],
    ['caminos-de-prueba', 'Caminos'],
    ['si-algo-no-sale', 'Si algo no sale'],
  ] as const) {
    const link = nav.getByRole('link', { name: label, exact: true });
    await expect(link).toHaveAttribute('href', `#${id}`);
    await expect(link).toHaveAttribute('data-router', 'off');
    await expect(section.locator(`#${id}`)).toHaveCount(1);
  }

  // Qué necesitas: the four requirements and the two public stores with their payment modes.
  const needs = section.locator('.landing__guide-needs');
  await expect(needs.getByRole('heading', { level: 3, name: GUIDE_NEEDS_TITLE })).toBeVisible();
  await expect(needs.locator('.landing__guide-needs-item')).toHaveCount(4);
  await expect(needs.locator('.landing__guide-store-name')).toHaveText(['Súper Al Tiro Demo', 'Kati']);
  await expect(needs).toContainText('banco simulado: no se mueve dinero.');
  await expect(needs).toContainText('cobro real con CoDi a la cuenta CoDi que ofrece el Hackatón.');
  await expect(needs).toContainText('Total a pagar');

  // Catálogo de prueba: 12 products + the unknown-code row, every code copyable.
  const catalog = section.locator('.landing__guide-catalog');
  await expect(catalog.getByRole('heading', { level: 3, name: 'Catálogo de prueba' })).toBeVisible();
  await expectGuideCatalog(page);
  // On phones the inline barcodes stay hidden (the printable sheet covers them); the copy widgets
  // and the sheet link are what a judge uses here.
  await expect(catalog.locator('svg.landing__guide-barcode').first()).toBeHidden();
  await expect(catalog.locator('at-copy-value[value="7509990000012"]')).toBeVisible();
  const sheet = catalog.locator('a.landing__guide-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Códigos para escanear desde otra pantalla');
  await expect(sheet).toHaveAttribute('href', SHEET_HREF);
  await expect(sheet).toHaveAttribute('target', '_blank');
  await expect(sheet).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(sheet).toHaveAttribute('data-router', 'off');

  // Caminos de prueba: six native <details>; the first opens so the action + "Debes ver" pattern
  // is visible without a tap, and the other five open with a plain tap on their summary.
  const paths = section.locator('.landing__guide-paths-block');
  await expect(paths.getByRole('heading', { level: 3, name: 'Caminos de prueba' })).toBeVisible();
  await expect(paths.locator('ol.landing__guide-paths > li.landing__guide-path-item')).toHaveCount(6);
  await expect(paths.locator('details.landing__guide-path')).toHaveCount(6);
  await expect(paths.locator('details#camino-1')).toHaveAttribute('open', '');
  await expect(paths.locator('details#camino-1 .landing__guide-action').first()).toBeVisible();

  for (const path of GUIDE_PATHS) {
    const details = paths.locator(`details#${path.id}`);
    const summary = details.locator('summary.landing__guide-path-summary');
    await expect(summary.locator('.landing__guide-path-title')).toHaveText(path.title);
    await expect(summary.locator('.landing__guide-path-meta')).toHaveText(path.meta);
    await expect(details.locator('.landing__guide-path-intro')).toHaveText(path.summary);
    const steps = details.locator('ol.landing__guide-steps > li.landing__guide-step');
    await expect(steps).toHaveCount(path.steps);
    await expect(details.locator('ol.landing__guide-steps')).toHaveAttribute(
      'aria-label',
      `${path.title}: Pasos`,
    );
    for (let index = 0; index < path.steps; index++) {
      const step = steps.nth(index);
      await expect(
        step.locator('.landing__guide-action'),
        `${path.id} step ${index + 1} action`,
      ).not.toBeEmpty();
      await expect(step.locator('.landing__guide-expect-label')).toHaveText('Debes ver');
      await expect(
        step.locator('.landing__guide-expect-text'),
        `${path.id} step ${index + 1} expect`,
      ).not.toBeEmpty();
    }
  }

  for (const path of GUIDE_PATHS.slice(1)) {
    const details = paths.locator(`details#${path.id}`);
    await expect(details).not.toHaveAttribute('open', '');
    await details.locator('summary').click();
    await expect(details).toHaveAttribute('open', '');
    await expect(details.locator('.landing__guide-action').first()).toBeVisible();
  }

  // Camino 4 lists the four exit outcomes a reviewer can provoke; Camino 6 keeps its read-only note.
  const outcomes = paths.locator('details#camino-4 .landing__guide-outcome');
  await expect(outcomes).toHaveCount(4);
  await expect(outcomes.locator('.landing__guide-outcome-title')).toHaveText([
    'Puede pasar (comprobante válido)',
    'Revisión rápida',
    'Este comprobante ya se escaneó',
    'Este comprobante es de otra tienda',
  ]);
  await expect(paths.locator('details#camino-6 .landing__guide-path-note')).toContainText('Archivar tienda');

  // Si algo no sale: the six common problems, each with what happened and what to do.
  const trouble = section.locator('.landing__guide-trouble');
  await expect(trouble.getByRole('heading', { level: 3, name: GUIDE_TROUBLE_TITLE })).toBeVisible();
  await expect(trouble.locator('.landing__guide-trouble-row')).toHaveCount(6);
  await expect(trouble.locator('.landing__guide-trouble-problem')).toHaveText([
    'Sin permiso de cámara',
    'Un código no aparece',
    'La cámara no lee el código',
    'El cobro vence',
    'Tu banco rechaza un monto muy pequeño',
    'Sin conexión',
  ]);
  await expect(trouble).toContainText('No encontramos este producto');
  await expect(trouble).toContainText('El cobro venció');
  await expect(trouble).toContainText('Guardado sin conexión');
});

test('the hero "Guía de pruebas" link reveals the section without resetting the landing (#418)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();
  await expect(guideHeading(page)).toBeVisible();

  // A marker on the rendered landing: the router replaces <at-landing> whenever it re-renders the
  // screen, so this attribute only survives if the in-page jump stayed in the same document.
  await page.evaluate(() => {
    const landing = document.querySelector('.landing');
    if (!landing) throw new Error('the landing is not rendered');
    landing.setAttribute('data-e2e-marker', 'same-render');
  });

  const link = heroGuideLink(page);
  await expect(link).toHaveAttribute('data-router', 'off');
  await link.click();

  await expect(page).toHaveURL(/#pruebas$/);
  await expect(guideHeading(page)).toBeInViewport();
  await expect(guideSection(page)).toBeInViewport();
  // The same rendered landing (no reset), scrolled down to the guide.
  await expect(page.locator('.landing')).toHaveAttribute('data-e2e-marker', 'same-render');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.scrollY), 'the page scrolled down to the guide').toBeGreaterThan(0);
});

test('the guide in-page index scrolls to each block without resetting the landing (#418)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(guideHeading(page)).toBeVisible();
  await page.evaluate(() => {
    const landing = document.querySelector('.landing');
    if (!landing) throw new Error('the landing is not rendered');
    landing.setAttribute('data-e2e-marker', 'same-render');
  });

  for (const [id, label] of [
    ['que-necesitas', 'Qué necesitas'],
    ['catalogo-de-prueba', 'Catálogo'],
    ['caminos-de-prueba', 'Caminos'],
    ['si-algo-no-sale', 'Si algo no sale'],
  ] as const) {
    const link = guideSection(page)
      .locator('nav.landing__guide-nav')
      .getByRole('link', { name: label, exact: true });
    await expect(link).toHaveAttribute('data-router', 'off');
    await link.click();

    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    const block = guideSection(page).locator(`#${id}`);
    await expect(block).toBeInViewport();
    // `scroll-margin-block-start: var(--space-5)` puts the block just under the top edge.
    const rect = await box(block);
    expect(rect.y, `#${id} aligned under the top edge`).toBeGreaterThanOrEqual(-1);
    expect(rect.y, `#${id} scrolled into view`).toBeLessThanOrEqual(80);
    // Still the same landing element: a router re-render would have scrolled to the top instead.
    await expect(page.locator('.landing')).toHaveAttribute('data-e2e-marker', 'same-render');
    expect(await page.evaluate(() => window.scrollY), `#${id} scrolled the page`).toBeGreaterThan(0);
  }
});

test('a direct /#pruebas load lands on the guide and focuses its heading (#418)', async ({ page }) => {
  await page.goto('/#pruebas');
  // The landing is rendered asynchronously; the heading appearing is the signal that it is ready.
  await expect(guideHeading(page)).toBeVisible();
  await expect(page).toHaveURL(/#pruebas$/);

  // The router first paints the landing, scrolls to the top and focuses the h1; the guide's reveal
  // then scrolls the section into view and moves focus to its heading.
  await expect(guideHeading(page)).toBeFocused();
  await expect(guideHeading(page)).toBeInViewport();
  await expect(guideSection(page)).toBeInViewport();
  const { height } = viewport(page);
  const heading = await box(guideHeading(page));
  expect(heading.y, 'the heading is at or below the top edge').toBeGreaterThanOrEqual(-1);
  expect(heading.y, 'the heading is inside the viewport').toBeLessThanOrEqual(height);
  expect(await page.evaluate(() => window.scrollY), 'the page scrolled down to the guide').toBeGreaterThan(0);

  // The section is really rendered, not only an anchor target.
  await expect(guideSection(page).locator('details.landing__guide-path')).toHaveCount(6);
  await expect(guideSection(page).locator('tr.landing__guide-row')).toHaveCount(13);
});

test('a catalog code copies to the clipboard and announces success (#418)', async ({ page }) => {
  await page.goto('/');
  await expect(guideHeading(page)).toBeVisible();
  const section = guideSection(page);

  // The copy button sits in its row, keeps a 44 px target and names the code it copies (WCAG 2.5.3).
  const unitRow = section.locator('tr.landing__guide-row', { hasText: 'Artículo de prueba ($1)' });
  const unitButton = unitRow.getByRole('button', {
    name: 'Copiar el código 7509990000012',
    exact: true,
  });
  await expect(unitButton).toBeVisible();
  expect((await box(unitButton)).height, 'copy target height').toBeGreaterThanOrEqual(44);

  // Real clipboard access: the click is the user gesture, the read needs the permission.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(page.url()).origin,
  });
  const widget = unitRow.locator('at-copy-value[value="7509990000012"]');
  await unitButton.click();
  await expect(unitButton).toHaveClass(/at-copy-value--copied/);
  await expect(widget.locator('[role="status"]')).toHaveText('Código copiado');
  expect(await page.evaluate(() => navigator.clipboard.readText()), 'clipboard holds the code').toBe(
    '7509990000012',
  );

  // A weighed row copies each scale label separately, named by its weight.
  const weighedRow = section.locator('tr.landing__guide-row', { hasText: 'Jitomate saladet' });
  const scaleButton = weighedRow.getByRole('button', {
    name: 'Copiar el código de 500 g: 2000042005009',
    exact: true,
  });
  await expect(scaleButton).toBeVisible();
  await scaleButton.click();
  await expect(scaleButton).toHaveClass(/at-copy-value--copied/);
  expect(await page.evaluate(() => navigator.clipboard.readText()), 'clipboard holds the scale label').toBe(
    '2000042005009',
  );
});

test('the guide has no WCAG 2.2 AA axe violations at 360×780 (#418)', async ({ page }) => {
  await page.goto('/');
  await expect(guideHeading(page)).toBeVisible();
  // Open every path so axe audits the steps, outcomes and notes, not only the summaries.
  await guideSection(page)
    .locator('details.landing__guide-path')
    .evaluateAll((paths) => {
      for (const path of paths) (path as HTMLDetailsElement).open = true;
    });
  await expect(guideSection(page).locator('.landing__guide-action').first()).toBeVisible();
  await expectNoAxeViolations(page, '#pruebas');
});

test('the guide respects reduced motion and opens paths without animation (#418)', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(guideHeading(page)).toBeVisible();

  // Native <details>: a tap on the summary opens the path with no script and no transition.
  const details = guideSection(page).locator('details#camino-2');
  await expect(details).not.toHaveAttribute('open', '');
  await details.locator('summary').click();
  await expect(details).toHaveAttribute('open', '');
  await expect(details.locator('.landing__guide-action').first()).toBeVisible();

  // The one motion the section defines (the summary chevron) sits behind no-preference, so under
  // reduced motion nothing animates or transitions.
  const motion = await guideSection(page)
    .locator('.landing__guide-path-summary > .at-icon')
    .first()
    .evaluate((node) => {
      const style = getComputedStyle(node);
      return { animationName: style.animationName, transitionDuration: style.transitionDuration };
    });
  expect(motion.animationName, 'no animation under reduced motion').toBe('none');
  expect(motion.transitionDuration, 'no transition under reduced motion').toBe('0s');
});

test('the printable code sheet opens in a new tab and shows the catalog barcodes (#418)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(guideHeading(page)).toBeVisible();
  const sheet = guideSection(page).locator('a.landing__guide-sheet');
  await expect(sheet).toHaveAttribute('href', SHEET_HREF);
  await expect(sheet).toHaveAttribute('target', '_blank');

  // The sheet is a static HTML page outside the SPA, served by the PWA preview.
  const response = await page.request.get(SHEET_HREF);
  expect(response.status(), `GET ${SHEET_HREF}`).toBe(200);
  expect(response.headers()['content-type'] ?? '').toContain('text/html');
  const html = await response.text();
  for (const code of GUIDE_CODES) {
    expect(html, `the printable sheet carries the ${code} barcode`).toContain(`aria-label="EAN-13 ${code}"`);
  }

  // The link actually opens it in a new tab, with the barcode SVGs a judge can scan.
  const [popup] = await Promise.all([page.waitForEvent('popup'), sheet.click()]);
  await popup.waitForLoadState('domcontentloaded');
  await expect(popup).toHaveURL(/\/codigos-demo\.html$/);
  await expect(
    popup.getByRole('heading', { level: 1, name: 'Códigos de prueba · Súper Al Tiro Demo' }),
  ).toBeVisible();
  await expect(popup.locator('main article svg')).toHaveCount(70);
  await expect(popup.locator('svg[aria-label="EAN-13 7509990000012"]')).toHaveCount(1);
  await expect(popup.locator('svg[aria-label="EAN-13 2000042005009"]')).toHaveCount(1);
});

test('a buyer signs in and lands on the new home, /tiendas', async ({ page }) => {
  await signInBuyer(page);

  await expect(page).toHaveURL(/\/tiendas$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Escanea el QR de la entrada' })).toBeVisible();
  await expect(page.locator('.home__store').first()).toBeVisible();
});

test('"El mercado" shows sourced, dated figures between "Para quién es" and the demo accounts (#419)', async ({
  page,
}) => {
  await page.goto('/');
  const section = page.locator('.landing__market');
  await expect(section).toBeVisible();
  await expect(section.getByRole('heading', { level: 2, name: 'El mercado' })).toBeVisible();

  // The section sits after "Para quién es" and before the demo accounts, in that order.
  const order = await page.evaluate(() => {
    const audience = document.querySelector('.landing__audience');
    const market = document.querySelector('.landing__market');
    const demo = document.querySelector('.landing__demo');
    if (!audience || !market || !demo) return null;
    return {
      afterAudience: Boolean(audience.compareDocumentPosition(market) & Node.DOCUMENT_POSITION_FOLLOWING),
      beforeDemo: Boolean(market.compareDocumentPosition(demo) & Node.DOCUMENT_POSITION_FOLLOWING),
    };
  });
  expect(order).toEqual({ afterAudience: true, beforeDemo: true });

  // Four tiles, each with the visible number, its cut-off date, a "Fuente:" line and a safe link.
  const tiles = [
    {
      id: 'codi-accounts',
      value: '22.1 millones',
      asOf: 'Datos al 17 de noviembre de 2025',
      source: 'Fuente: Banco de México, codi.org.mx, 17 de noviembre de 2025',
    },
    {
      id: 'codi-merchants',
      value: '1,081',
      asOf: 'Datos al 31 de diciembre de 2025',
      source: 'Fuente: Banco de México, Informe Anual 2025, 11 de septiembre de 2026',
    },
    {
      id: 'cash-small-purchases',
      value: '85%',
      asOf: 'Datos de 2024',
      source: 'Fuente: INEGI y CNBV, ENIF 2024, 13 de marzo de 2025',
    },
    {
      id: 'tiendas-3b-ticket',
      value: '$94.90',
      asOf: 'Datos al 31 de diciembre de 2025',
      source: 'Fuente: Tiendas 3B (BBB Foods), reporte de resultados 2025, 11 de marzo de 2026',
    },
  ] as const;
  await expect(section.locator('.landing__market-figure')).toHaveCount(tiles.length);

  for (const tile of tiles) {
    const card = section.locator(`[data-figure-id="${tile.id}"]`);
    await expect(card.locator('.landing__market-value')).toHaveText(tile.value);
    await expect(card.locator('.landing__market-asof')).toHaveText(tile.asOf);
    await expect(card.locator('.landing__market-definition')).not.toBeEmpty();
    const link = card.getByRole('link');
    await expect(link).toContainText(tile.source);
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link).toHaveAttribute('target', '_blank');
    expect(await link.getAttribute('href')).toMatch(/^https:\/\//);
    // The source link is a real touch target (>= 44 px tall).
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }

  // The limit of the figures is visible in the same section.
  const note = section.locator('.landing__market-note');
  await expect(note).toContainText('Lo que no medimos');
  await expect(note).toContainText(
    'No publicamos ventas perdidas en las filas, costo de manejar efectivo ni tasa de conversión.',
  );
  await expectNoHorizontalOverflow(page);
  // WCAG 2.2 AA: the section has no axe violations at the reference phone width. Audit the
  // reduced-motion state so the scroll-driven reveal cannot leave the note mid-fade.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expectNoAxeViolations(page, '#mercado');
});

test('the market section stays inside the column at 200 % text (#419)', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  const section = page.locator('.landing__market');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('heading', { level: 2, name: 'El mercado' })).toBeVisible();
  await expect(section.locator('.landing__market-value')).toHaveCount(4);
  await expect(section.locator('.landing__market-source').first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('/#mercado deep-links to the market section and focuses its heading (#419)', async ({ page }) => {
  await page.goto('/#mercado');

  const section = page.locator('#mercado');
  await expect(section).toBeVisible();
  const heading = section.getByRole('heading', { level: 2, name: 'El mercado' });
  // The router mounts the screen and resets the scroll; the landing then focuses the section.
  await expect(heading).toBeFocused();

  // The section is in the viewport, not left below the fold at the top of the page.
  await expect
    .poll(async () => {
      const rect = await section.boundingBox();
      const height = page.viewportSize()?.height ?? 780;
      return rect ? rect.y < height && rect.y + rect.height > 0 : false;
    })
    .toBe(true);
  expect(new URL(page.url()).hash).toBe('#mercado');
  await expectNoHorizontalOverflow(page);
});

test('a signed-in account can come back to the presentation and Inicio adapts', async ({ page }) => {
  await signInBuyer(page);
  await page.goto('/');

  // `/` never redirects a signed-in person: the presentation stays public (#362).
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Escanea, paga con CoDi y sal sin hacer fila' }),
  ).toBeVisible();
  // With an account hint, Inicio goes to the role home instead of the login.
  await expect(page.getByRole('link', { name: 'Inicio' }).first()).toHaveAttribute('href', '/tiendas');
  await expectAboveTheFold(page, page.getByRole('link', { name: 'Inicio' }).first());
  // The demo action always opens the published accounts: the login itself forwards a session.
  await expect(page.getByRole('link', { name: 'Probar la demo' })).toHaveAttribute(
    'href',
    '/entrar?cuentas=abiertas',
  );
});
