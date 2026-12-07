#!/usr/bin/env node
/**
 * Audit harness for issue #26 ("Experience and design" / "Technical execution" evidence).
 *
 * It is evidence tooling, not application code: it drives the built PWA served by the API in
 * `ADAPTERS=fake` mode and writes the raw artefacts under `docs/evidence/`. Every number in
 * `docs/evidence/accessibility-performance-audit.md` comes from one of those files.
 *
 * Usage (from the repository root, with the server already running on AUDIT_BASE_URL):
 *
 *   npm run build
 *   PORT=3000 ADAPTERS=fake PWA_DIST_PATH=apps/pwa/dist SEED_DEMO_SALES=true \
 *     node apps/api/dist/main/server.js &
 *   CHROME_PATH=... node docs/evidence/audit-harness.mjs <mode>
 *
 * Modes: recon | axe | checks | cwv | lighthouse | all
 *
 * Optional: `AUDIT_SHOT_DIR=/tmp/text200` (axe mode) also saves the 200 %-text screenshot of
 * every screen, for the representative captures in `docs/screenshots/a11y-text-200/`.
 *
 * Extra tooling is installed without touching the lockfile:
 *   npm i --no-save --package-lock=false axe-core@4 lighthouse@12.8.2
 *
 * The Lighthouse profile mirrors `docs/PERFORMANCE.md`: Lighthouse 12.8.2, Chrome for Testing
 * from Playwright, mobile form factor (Moto G Power viewport), 4x CPU slowdown and simulated
 * Slow 4G. Authenticated screens are audited by seeding a real browser profile (localStorage
 * shopper session, HttpOnly merchant cookie) and cold-loading the URL in a copy of that profile
 * with the HTTP cache, code cache and service worker removed, and Lighthouse's storage reset
 * disabled — otherwise the run would erase the session. Screens behind a staff session cannot be
 * audited by Lighthouse (the token lives in sessionStorage, which never survives a new process);
 * those are covered by axe instead and the report says so.
 */
import { chromium } from '@playwright/test';
import { createRequire } from 'node:module';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.AUDIT_BASE_URL ?? 'http://localhost:3000';
const CHROME_PATH = process.env.CHROME_PATH ?? chromium.executablePath();
const WORK = '/tmp/al-tiro-audit';
const PROFILES = join(WORK, 'profiles');
const OUT = {
  lighthouse: join(HERE, 'lighthouse'),
  axe: join(HERE, 'axe'),
  a11y: join(HERE, 'a11y'),
  cwv: join(HERE, 'cwv'),
  checks: join(HERE, 'checks'),
};
/** Optional: `AUDIT_SHOT_DIR=/tmp/text200` saves one 200 %-text screenshot per screen. */
const SHOT_DIR = process.env.AUDIT_SHOT_DIR ?? null;

// ---------------------------------------------------------------------------------------------
// axe-core settings: WCAG 2.2 AA plus the `best-practice` rules, reported separately.
// ---------------------------------------------------------------------------------------------
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice'];
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const CAMERA_FLAGS = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
const LIGHTHOUSE_CATEGORIES = ['performance', 'accessibility', 'best-practices'];

// ---------------------------------------------------------------------------------------------
// Journeys. Each setup starts from a blank page and leaves the browser on the screen under test,
// the way a shopper, staff member or merchant would reach it.
// ---------------------------------------------------------------------------------------------
const waitFeature = (page, id) => page.waitForSelector(`[data-feature="${id}"]`, { state: 'attached' });
const settle = async (page) => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
};

async function signInStaff(page) {
  await page.goto(`${BASE}/staff`);
  await page.getByLabel('Código de tienda').fill('demo');
  await page.getByLabel('PIN', { exact: true }).fill('4821');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByRole('heading', { level: 1, name: /Personal de apoyo/ }).waitFor();
}

async function signInMerchant(page) {
  await page.goto(`${BASE}/alta`);
  await page.getByLabel('Correo electrónico').fill('demo@al-tiro.mx');
  await page.getByLabel('Contraseña', { exact: true }).fill('al-tiro-demo');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(/\/alta$/);
  await waitFeature(page, 'merchant-onboarding');
}

async function enterStore(page) {
  await page.goto(`${BASE}/s/demo`);
  await page.getByRole('button', { name: 'Empezar a escanear' }).click();
  await waitFeature(page, 'scanner');
  await page.getByRole('heading', { level: 1, name: 'Escanea tus productos' }).waitFor();
}

async function addProduct(page, barcode) {
  await page.getByRole('button', { name: 'Escribir código' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Escribe el código' });
  await dialog.waitFor();
  await page.getByLabel('Número del código de barras').fill(barcode);
  await page.getByRole('button', { name: 'Agregar producto' }).click();
  await dialog.waitFor({ state: 'hidden' });
}

/** Door QR → scanner → two products → cart. */
async function reachCart(page) {
  await enterStore(page);
  await addProduct(page, '7501055901425'); // Leche alpura 1 L, $28.50
  await addProduct(page, '7501295600157'); // Leche Santa Clara 1 L, $31.00
  await page.getByRole('link', { name: 'Ver carrito' }).click();
  await waitFeature(page, 'cart');
}

async function reachCheckout(page) {
  await reachCart(page);
  await page.getByRole('button', { name: /^Pagar \$/ }).click();
  await waitFeature(page, 'checkout');
}

async function sendPayment(page) {
  await page.getByLabel('Tu número celular').fill('5512345678');
  await page.getByRole('button', { name: /^Pagar \$.* con CoDi$/ }).click();
  await page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' }).waitFor();
}

async function reachReceipt(page) {
  await reachCheckout(page);
  await sendPayment(page);
  await page.getByRole('button', { name: 'Aprobar pago' }).click();
  await page.waitForURL(/\/comprobante$/);
  await waitFeature(page, 'exit-pass');
}

// ---------------------------------------------------------------------------------------------
// The screens. `lighthouse` false means Lighthouse cannot reach the state (staff sessionStorage)
// and the screen is covered by axe only.
// ---------------------------------------------------------------------------------------------
const SCREENS = [
  { id: 'home', name: 'Inicio (landing)', path: '/', feature: 'home', profile: 'public', lighthouse: 3 },
  {
    id: 'store-entry',
    name: 'Entrada de tienda',
    path: '/s/demo',
    feature: 'store-entry',
    profile: 'public',
    lighthouse: 3,
  },
  {
    id: 'store-unknown',
    name: 'Entrada · tienda desconocida',
    path: '/s/no-existe',
    feature: 'store-entry',
    profile: 'public',
    lighthouse: 3,
  },
  {
    id: 'privacy',
    name: 'Aviso de privacidad',
    path: '/privacidad',
    feature: 'privacy',
    profile: 'public',
    lighthouse: 3,
  },
  {
    id: 'not-found',
    name: 'Página no encontrada (404)',
    path: '/no-existe',
    feature: null,
    shellMessage: 'not-found',
    profile: 'public',
    lighthouse: 3,
  },
  {
    id: 'merchant-auth',
    name: 'Alta · entrar a tu cuenta',
    path: '/alta/acceso',
    feature: 'merchant-auth',
    profile: 'public',
    lighthouse: 3,
  },
  {
    id: 'merchant-onboarding',
    name: 'Alta · tu tienda (sesión de comerciante)',
    path: '/alta',
    feature: 'merchant-onboarding',
    profile: 'merchant',
    lighthouse: 3,
  },
  {
    id: 'merchant-payments',
    name: 'Alta · conectar pey (sesión de comerciante)',
    path: '/alta/pagos/store-demo',
    feature: 'merchant-payments',
    profile: 'merchant',
    lighthouse: 3,
  },
  {
    id: 'merchant-metrics',
    name: 'Panel de métricas (sesión de comerciante)',
    path: '/panel?tienda=store-demo',
    feature: 'merchant-metrics',
    profile: 'merchant',
    lighthouse: 3,
  },
  {
    id: 'staff-auth',
    name: 'Personal · entrar (sin sesión)',
    path: '/staff',
    feature: 'staff-shell',
    profile: 'public',
    lighthouse: 3,
  },
  {
    id: 'staff-verify-signedout',
    name: 'Verificar · sesión terminada',
    path: '/staff/verificar',
    feature: 'staff-verify-pass',
    profile: 'public',
    lighthouse: 3,
  },
  {
    id: 'scanner',
    name: 'Escáner',
    path: '/escanear',
    feature: 'scanner',
    profile: 'shopper',
    lighthouse: 3,
  },
  { id: 'cart', name: 'Carrito', path: '/carrito', feature: 'cart', profile: 'shopper', lighthouse: 3 },
  {
    id: 'checkout',
    name: 'Pagar con CoDi (formulario)',
    path: '/pagar',
    feature: 'checkout',
    profile: 'shopper',
    lighthouse: 3,
  },
  {
    id: 'checkout-waiting',
    name: 'Pagar con CoDi (esperando al banco)',
    path: '/pagar',
    feature: 'checkout',
    profile: 'shopper-waiting',
    lighthouse: 3,
  },
  {
    id: 'exit-pass-empty',
    name: 'Comprobante · aún sin pago',
    path: '/comprobante',
    feature: 'exit-pass',
    profile: 'shopper',
    lighthouse: 3,
  },
  {
    id: 'exit-pass',
    name: 'Comprobante pagado (QR en vivo)',
    path: '/comprobante',
    feature: 'exit-pass',
    profile: 'shopper-paid',
    lighthouse: 3,
  },
  {
    id: 'staff-home',
    name: 'Personal · inicio (sesión de personal)',
    path: '/staff',
    feature: 'staff-shell',
    profile: 'staff',
    lighthouse: false,
    note: 'sessionStorage no sobrevive a un proceso nuevo: sólo axe',
  },
  {
    id: 'staff-verify',
    name: 'Personal · verificar con cámara (sesión de personal)',
    path: '/staff/verificar',
    feature: 'staff-verify-pass',
    profile: 'staff',
    lighthouse: false,
    note: 'sessionStorage no sobrevive a un proceso nuevo: sólo axe',
  },
];

const SETUPS = {
  home: async (page) => {
    await page.goto(`${BASE}/`);
    await waitFeature(page, 'home');
  },
  'store-entry': async (page) => {
    await page.goto(`${BASE}/s/demo`);
    await waitFeature(page, 'store-entry');
  },
  'store-unknown': async (page) => {
    await page.goto(`${BASE}/s/no-existe`);
    await waitFeature(page, 'store-entry');
  },
  privacy: async (page) => {
    await page.goto(`${BASE}/privacidad`);
    await waitFeature(page, 'privacy');
  },
  'not-found': async (page) => {
    await page.goto(`${BASE}/no-existe`);
    await page.waitForSelector('[data-shell-message="not-found"]');
  },
  'merchant-auth': async (page) => {
    await page.goto(`${BASE}/alta/acceso`);
    await waitFeature(page, 'merchant-auth');
  },
  'merchant-onboarding': async (page) => {
    await signInMerchant(page);
    await page.goto(`${BASE}/alta`);
    await waitFeature(page, 'merchant-onboarding');
  },
  'merchant-payments': async (page) => {
    await signInMerchant(page);
    await page.goto(`${BASE}/alta/pagos/store-demo`);
    await waitFeature(page, 'merchant-payments');
  },
  'merchant-metrics': async (page) => {
    await signInMerchant(page);
    await page.goto(`${BASE}/panel?tienda=store-demo`);
    await waitFeature(page, 'merchant-metrics');
  },
  'staff-auth': async (page) => {
    await page.goto(`${BASE}/staff`);
    await waitFeature(page, 'staff-shell');
  },
  'staff-verify-signedout': async (page) => {
    await page.goto(`${BASE}/staff/verificar`);
    await waitFeature(page, 'staff-verify-pass');
  },
  scanner: async (page) => {
    await enterStore(page);
  },
  cart: async (page) => {
    await reachCart(page);
  },
  checkout: async (page) => {
    await reachCheckout(page);
  },
  'checkout-waiting': async (page) => {
    await reachCheckout(page);
    await sendPayment(page);
  },
  'exit-pass-empty': async (page) => {
    await enterStore(page);
    await page.goto(`${BASE}/comprobante`);
    await waitFeature(page, 'exit-pass');
  },
  'exit-pass': async (page) => {
    await reachReceipt(page);
  },
  'staff-home': async (page) => {
    await signInStaff(page);
  },
  'staff-verify': async (page) => {
    await signInStaff(page);
    await page.goto(`${BASE}/staff/verificar`);
    await waitFeature(page, 'staff-verify-pass');
  },
};

// Profile seeds for Lighthouse. A seed runs once; the resulting profile is copied into a fresh
// run directory (cache and service worker removed) before every Lighthouse run.
const PROFILE_SEEDS = {
  public: async () => undefined,
  shopper: async (page) => {
    await reachCart(page);
  },
  'shopper-waiting': async (page) => {
    await reachCheckout(page);
    await sendPayment(page);
  },
  'shopper-paid': async (page) => {
    await reachReceipt(page);
  },
  merchant: async (page) => {
    await signInMerchant(page);
  },
  staff: async (page) => {
    await signInStaff(page);
  },
};

// ---------------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------------
const log = (...args) => console.log('[audit]', ...args);
const round = (value, digits = 0) => (value === undefined ? undefined : Number(value.toFixed(digits)));
const ensureDirs = () => Object.values(OUT).forEach((dir) => mkdirSync(dir, { recursive: true }));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const today = () => new Date().toISOString();

async function launchBrowser() {
  return chromium.launch({ headless: true, args: CAMERA_FLAGS });
}

async function openMobilePage(browser) {
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
    reducedMotion: 'no-preference',
  });
  const page = await context.newPage();
  return { context, page };
}

async function openScreen(browser, screen) {
  const { context, page } = await openMobilePage(browser);
  await SETUPS[screen.id](page);
  await settle(page);
  return { context, page };
}

/** A screen was reached (not a gate/redirect): the router rendered the expected feature or message. */
async function reachedExpected(page, screen) {
  return page.evaluate((s) => {
    const feature = document.querySelector('[data-feature]')?.getAttribute('data-feature');
    if (s.shellMessage) {
      return document.querySelector(`[data-shell-message="${s.shellMessage}"]`) !== null;
    }
    return feature === s.feature;
  }, screen);
}

// ---------------------------------------------------------------------------------------------
// axe + page heuristics
// ---------------------------------------------------------------------------------------------
const PAGE_HEURISTICS = () => {
  const round = (value, digits = 0) => (value === undefined ? undefined : Number(value.toFixed(digits)));
  const labelOf = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria.trim();
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
        .trim();
      if (text) return text;
    }
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text) return text;
    const img = el.querySelector('img[alt]');
    if (img) return img.getAttribute('alt').trim();
    return el.getAttribute('title')?.trim() ?? '';
  };
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : '';
    const classes =
      typeof el.className === 'string' && el.className
        ? `.${el.className.trim().split(/\s+/).join('.')}`
        : '';
    return `${el.tagName.toLowerCase()}${id}${classes}`.slice(0, 80);
  };
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  const INTERACTIVE =
    'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=switch], [tabindex]:not([tabindex="-1"])';
  const elements = [...document.querySelectorAll(INTERACTIVE)].filter(visible);
  const inlineLink = (el) =>
    el.tagName === 'A' && el.closest('p, li, span') !== null && getComputedStyle(el).display === 'inline';
  const targets = elements.map((el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const role = el.getAttribute('role') ?? (el.tagName === 'A' ? 'link' : el.tagName.toLowerCase());
    const fontSize = Number.parseFloat(style.fontSize);
    return {
      selector: describe(el),
      role,
      name: labelOf(el).slice(0, 90),
      width: round(rect.width, 1),
      height: round(rect.height, 1),
      inlineTextLink: inlineLink(el),
      fontSize: round(fontSize, 1),
    };
  });
  const iconOnly = targets.filter((t) => t.name === '' || t.name.length === 0);
  const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => ({
    level: Number(h.tagName[1]),
    text: (h.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
  }));
  const headingLevels = headings.map((h) => h.level);
  const headingSkips = [];
  for (let i = 1; i < headingLevels.length; i++) {
    if (headingLevels[i] - headingLevels[i - 1] > 1)
      headingSkips.push(headings[i - 1].text || `h${headingLevels[i - 1]}`);
  }
  const active = document.activeElement;
  const liveRegions = [
    ...document.querySelectorAll('[aria-live], [role=status], [role=alert], [role=log]'),
  ].map((el) => ({
    selector: describe(el),
    role: el.getAttribute('role'),
    live: el.getAttribute('aria-live'),
    text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 140),
  }));
  const landmarks = {
    main: document.querySelectorAll('main').length,
    header: document.querySelectorAll('header').length,
    footer: document.querySelectorAll('footer').length,
    nav: document.querySelectorAll('nav').length,
    mainLabelled: document.querySelector('main')?.getAttribute('aria-label') ?? null,
  };
  const menuButton = [...document.querySelectorAll('button')].find((b) =>
    forName(b).includes('Abrir el menú'),
  );

  function forName(el) {
    return el.getAttribute('aria-label') ?? el.textContent ?? '';
  }

  const overflow = () => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    overflows: document.documentElement.scrollWidth > window.innerWidth,
  });

  return {
    url: location.href,
    title: document.title,
    lang: document.documentElement.lang,
    feature: document.querySelector('[data-feature]')?.getAttribute('data-feature') ?? null,
    h1: [...document.querySelectorAll('h1')].map((h) => (h.textContent ?? '').replace(/\s+/g, ' ').trim()),
    headings,
    headingSkips,
    landmarks,
    liveRegions,
    menuButton: menuButton ? labelOf(menuButton) : null,
    focusAfterLoad: active
      ? {
          tag: active.tagName.toLowerCase(),
          text: (active.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 90),
        }
      : null,
    targets,
    targetSummary: {
      total: targets.length,
      under44: targets.filter((t) => !t.inlineTextLink && (t.width < 44 || t.height < 44)).length,
      under24: targets.filter((t) => !t.inlineTextLink && (t.width < 24 || t.height < 24)).length,
      smallTextUnder12px: targets.filter((t) => t.fontSize < 12).length,
      unnamed: iconOnly.length,
    },
    viewport360: overflow(),
  };
};

async function runAxe(page) {
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async (tags) => {
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations', 'incomplete', 'passes'],
    });
    const trim = (rule) => ({
      id: rule.id,
      impact: rule.impact,
      tags: rule.tags,
      help: rule.help,
      helpUrl: rule.helpUrl,
      nodes: rule.nodes.slice(0, 40).map((node) => ({
        target: node.target,
        html: node.html.slice(0, 400),
        failureSummary: node.failureSummary?.slice(0, 600),
      })),
      nodeCount: rule.nodes.length,
    });
    return {
      engine: result.testEngine.version,
      url: result.url,
      violations: result.violations.map(trim),
      incomplete: result.incomplete.map(trim),
      passCount: result.passes.length,
      inapplicableCount: result.inapplicable.length,
    };
  }, AXE_TAGS);
}

const NOMINAL_VIEWPORT_WIDTH = 360;

/** Document width against the layout viewport it was measured in. */
const READ_LAYOUT_WIDTH = () => {
  const innerWidth = window.innerWidth;
  const visualViewportWidth = window.visualViewport?.width ?? innerWidth;
  const scrollWidth = document.documentElement.scrollWidth;
  const bodyScrollWidth = document.body.scrollWidth;
  return {
    innerWidth,
    visualViewportWidth: Math.round(visualViewportWidth * 10) / 10,
    scrollWidth,
    bodyScrollWidth,
    layoutWidth: Math.max(scrollWidth, bodyScrollWidth),
    scrollWidthEqualsInnerWidth: scrollWidth === innerWidth,
  };
};

/**
 * WCAG 1.4.4 at 200 % text. Measured in a FORCED 360 px layout viewport (`isMobile: false`), so a
 * layout that cannot reflow is recorded as `layoutWidth > 360` instead of hiding behind Chrome's
 * mobile "zoom the widened page out" behaviour. The mobile-emulation reading is kept alongside as
 * the second signal (innerWidth widening is the same defect seen from the other side).
 */
async function measureText200(browser, screen) {
  const context = await browser.newContext({
    viewport: { width: NOMINAL_VIEWPORT_WIDTH, height: 780 },
    deviceScaleFactor: 2,
    isMobile: false,
    hasTouch: true,
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
  });
  const page = await context.newPage();
  try {
    await SETUPS[screen.id](page);
    await settle(page);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await page.waitForTimeout(300);
    const forced = await page.evaluate(() => {
      const innerWidth = window.innerWidth;
      const visualViewportWidth = window.visualViewport?.width ?? innerWidth;
      const scrollWidth = document.documentElement.scrollWidth;
      const bodyScrollWidth = document.body.scrollWidth;
      const viewport = {
        innerWidth,
        visualViewportWidth,
        scrollWidth,
        bodyScrollWidth,
        layoutWidth: Math.max(scrollWidth, bodyScrollWidth),
        scrollWidthEqualsInnerWidth: scrollWidth === innerWidth,
      };
      const limit = Math.min(360, innerWidth, visualViewportWidth);
      const hidden = (el) =>
        el.closest('.at-visually-hidden, [hidden]') !== null || !!el.closest('details:not([open])');
      const isOverflowing = (el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (rect.width <= 0) return false;
        if (style.overflowX === 'auto' || style.overflowX === 'scroll') return false;
        return el.scrollWidth > el.clientWidth + 1 || rect.right > limit + 1;
      };
      const all = [...document.querySelectorAll('body *')].filter((el) => {
        if (hidden(el)) return false;
        return isOverflowing(el);
      });
      const overflowing = all
        .filter((el) => !all.some((other) => other !== el && el.contains(other)))
        .slice(0, 12)
        .map((el) => {
          const rect = el.getBoundingClientRect();
          const className = typeof el.className === 'string' ? el.className : '';
          return {
            selector: `${el.tagName.toLowerCase()}${className ? `.${className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`,
            left: Math.round(rect.left * 10) / 10,
            right: Math.round(rect.right * 10) / 10,
            width: Math.round(rect.width * 10) / 10,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
          };
        });
      return { viewport, limit, overflowing };
    });
    const rootFontSize = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
    if (SHOT_DIR) {
      mkdirSync(SHOT_DIR, { recursive: true });
      await page.screenshot({ path: join(SHOT_DIR, `${screen.id}.png`) });
    }
    return {
      method:
        'forced 360 px layout viewport (isMobile: false), root font-size set to 200% through the CSSOM; layout widening = max(document.scrollWidth, body.scrollWidth) beyond min(360, innerWidth, visualViewport.width)',
      nominalViewportWidth: NOMINAL_VIEWPORT_WIDTH,
      rootFontSize,
      ...forced.viewport,
      widened: forced.viewport.layoutWidth > forced.limit + 1,
      overflowingElements: forced.overflowing,
    };
  } finally {
    await context.close();
  }
}

async function measureReflow(page, browser, screen) {
  const read = () => page.evaluate(READ_LAYOUT_WIDTH);
  const at360 = await read();
  await page.setViewportSize({ width: 320, height: 780 });
  await page.waitForTimeout(250);
  const at320 = await read();
  await page.setViewportSize({ width: 360, height: 780 });
  await page.waitForTimeout(150);
  const text200 = await measureText200(browser, screen);
  return {
    method:
      'scrollWidth vs innerWidth is recorded as its own signal: at360, then a 320 CSS px viewport resize. The 200 % root text size runs in a separate forced 360 px layout viewport so a widened layout cannot pass as a zoomed-out one.',
    at360,
    at320,
    text200,
  };
}

async function collectA11y(page, browser, screen) {
  const heuristics = await page.evaluate(PAGE_HEURISTICS);
  const reflow = await measureReflow(page, browser, screen);
  const aria = await page.locator('body').ariaSnapshot();
  return { ...heuristics, reflow, ariaSnapshot: aria };
}

async function modeAxe() {
  ensureDirs();
  const browser = await launchBrowser();
  const summary = [];
  for (const screen of SCREENS) {
    const started = Date.now();
    const { context, page } = await openScreen(browser, screen);
    const reached = await reachedExpected(page, screen);
    const axe = await runAxe(page);
    const a11y = await collectA11y(page, browser, screen);
    const record = {
      screen: screen.id,
      name: screen.name,
      path: screen.path,
      measuredAt: today(),
      reachedExpected: reached,
      axe,
      a11y,
    };
    writeJson(join(OUT.axe, `${screen.id}.json`), {
      screen: screen.id,
      name: screen.name,
      path: screen.path,
      measuredAt: record.measuredAt,
      reachedExpected: reached,
      url: a11y.url,
      title: a11y.title,
      axe: {
        engine: axe.engine,
        tags: AXE_TAGS,
        violations: axe.violations,
        incomplete: axe.incomplete,
        passCount: axe.passCount,
      },
    });
    writeJson(join(OUT.a11y, `${screen.id}.json`), {
      screen: screen.id,
      name: screen.name,
      path: screen.path,
      measuredAt: record.measuredAt,
      ...a11y,
    });
    const wcag = axe.violations.filter((v) => !v.tags.includes('best-practice'));
    const best = axe.violations.filter((v) => v.tags.includes('best-practice'));
    summary.push({
      screen: screen.id,
      name: screen.name,
      reachedExpected: reached,
      violations: axe.violations.length,
      wcagViolations: wcag.length,
      bestPracticeViolations: best.length,
      incomplete: axe.incomplete.length,
      passes: axe.passCount,
      ruleIds: axe.violations.map((v) => v.id),
      targetSummary: a11y.targetSummary,
      reflow: { at360: a11y.reflow.at360, at320: a11y.reflow.at320, text200: a11y.reflow.text200 },
      durationMs: Date.now() - started,
    });
    log(
      `axe ${screen.id}: ${axe.violations.length} violations, ${axe.incomplete.length} incomplete, reached=${reached}`,
    );
    await context.close();
  }
  const widenedScreens = summary
    .filter((screen) => screen.reflow.text200?.widened)
    .map((screen) => screen.screen);
  const widenedAt360 = summary
    .filter((screen) => !screen.reflow.at360?.scrollWidthEqualsInnerWidth)
    .map((screen) => screen.screen);
  writeJson(join(OUT.axe, 'summary.json'), {
    measuredAt: today(),
    baseUrl: BASE,
    tags: AXE_TAGS,
    screens: summary,
    uniqueViolationRules: [...new Set(summary.flatMap((s) => s.ruleIds))].sort(),
    // 200 % text (WCAG 1.4.4): a forced 360 px layout viewport, so `layoutWidth > 360` is a real
    // widening failure and not Chrome zooming a too-wide page out. `scrollWidth === innerWidth`
    // stays its own regression signal (it moves together with a widened mobile layout viewport).
    text200: {
      method: summary[0]?.reflow.text200?.method ?? null,
      nominalViewportWidth: 360,
      failingScreens: widenedScreens,
      scrollWidthMismatchAt360: widenedAt360,
    },
  });
  await browser.close();
  if (widenedScreens.length > 0) {
    log(
      `200% text FAILED: ${widenedScreens.length} screen(s) widen the 360 px layout viewport: ${widenedScreens.join(', ')}`,
    );
    process.exitCode = 1;
  } else {
    log('200% text: every screen keeps the 360 px layout viewport');
  }
  log('axe mode done');
}

// ---------------------------------------------------------------------------------------------
// Keyboard and installability checks
// ---------------------------------------------------------------------------------------------
const describeActive = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { tag: 'body' };
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      role: el.getAttribute('role'),
      label: (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 90),
      href: el.getAttribute('href'),
    };
  });

const focusRing = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const style = getComputedStyle(el);
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineColor: style.outlineColor,
      boxShadow: style.boxShadow === 'none' ? null : style.boxShadow.slice(0, 120),
    };
  });

async function modeChecks() {
  ensureDirs();
  const browser = await launchBrowser();
  const checks = { measuredAt: today(), baseUrl: BASE, keyboard: {}, installability: {} };

  // 1. Tab order and focus on the landing screen (no skip link is expected: record what Tab
  //    reaches first and whether a focused control shows a visible ring).
  {
    const { context, page } = await openMobilePage(browser);
    await page.goto(`${BASE}/`);
    await waitFeature(page, 'home');
    await settle(page);
    const tabOrder = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      tabOrder.push(await describeActive(page));
    }
    const firstFocusRing = await focusRing(page);
    const skipLink = await page.evaluate(() =>
      [...document.querySelectorAll('a')]
        .filter((a) => /^#/.test(a.getAttribute('href') ?? ''))
        .map((a) => ({
          href: a.getAttribute('href'),
          text: (a.textContent ?? '').trim(),
          visible: a.getBoundingClientRect().width > 0,
        })),
    );
    checks.keyboard.tabOrderHome = { tabOrder, firstFocusRing, skipLinks: skipLink };
    checks.keyboard.focusAfterLoadHome = await describeActive(page);
    await context.close();
  }

  // 2. Keyboard-only use of the app menu: opening, focus moves inside, focus stays inside
  //    (no keyboard trap escape problem), Escape closes and returns focus to the trigger.
  {
    const { context, page } = await openMobilePage(browser);
    await page.goto(`${BASE}/`);
    await waitFeature(page, 'home');
    const trigger = page.getByRole('button', { name: 'Abrir el menú' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Menú' });
    await dialog.waitFor();
    await page.waitForTimeout(250);
    const opened = await page.evaluate(() => {
      const dialog = document.querySelector('dialog[open]');
      const active = document.activeElement;
      return {
        open: !!dialog,
        activeInside: dialog ? dialog.contains(active) : false,
        active:
          !active || active === document.body ? 'browser-ui (document.body)' : active.tagName.toLowerCase(),
        activeLabel: active
          ? (active.getAttribute('aria-label') ?? active.textContent ?? '')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 60)
          : null,
        focusableInside: dialog
          ? dialog.querySelectorAll('a[href],button,[tabindex]:not([tabindex="-1"])').length
          : 0,
      };
    });
    const tabsInside = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      tabsInside.push(
        await page.evaluate(() => {
          const dialog = document.querySelector('dialog[open]');
          const active = document.activeElement;
          return {
            insideDialog: dialog ? dialog.contains(active) : false,
            outsideIsBrowserUi: !active || active === document.body,
            label: active
              ? (active.getAttribute('aria-label') ?? active.textContent ?? '')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 60)
              : null,
          };
        }),
      );
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const closed = await page.evaluate(() => ({
      openDialogs: document.querySelectorAll('dialog[open]').length,
      focusReturned: document.activeElement
        ? (document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent ?? '')
            .trim()
            .slice(0, 60)
        : null,
    }));
    checks.keyboard.appMenu = {
      opened,
      tabsInside,
      closed,
      stopsOutsideDialog: tabsInside.filter((t) => !t.insideDialog).length,
      stopsOutsideToPageContent: tabsInside.filter((t) => !t.insideDialog && !t.outsideIsBrowserUi).length,
    };
    await context.close();
  }

  // 3. Keyboard-only navigation: menu link → new screen; focus lands on the new h1 and the title
  //    changes (the router's screen-reader announcement).
  {
    const { context, page } = await openMobilePage(browser);
    await page.goto(`${BASE}/`);
    await waitFeature(page, 'home');
    await page.getByRole('button', { name: 'Abrir el menú' }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Menú' }).waitFor();
    await page.getByRole('link', { name: /Personal de apoyo/ }).focus();
    const beforeTitle = await page.title();
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/staff$/);
    await waitFeature(page, 'staff-shell');
    await page.waitForTimeout(400);
    checks.keyboard.focusAfterNavigation = {
      url: page.url(),
      titleBefore: beforeTitle,
      titleAfter: await page.title(),
      active: await describeActive(page),
      activeIsH1: await page.evaluate(() => document.activeElement?.tagName === 'H1'),
    };
    await context.close();
  }

  // 4. Keyboard-only checkout: the help bottom sheet traps focus, Escape closes it and focus
  //    returns to the trigger. This is the sheet in the middle of the paying journey.
  {
    const { context, page } = await openMobilePage(browser);
    await reachCheckout(page);
    await sendPayment(page);
    const trigger = page.getByRole('button', { name: '¿No te llegó el cobro?' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: '¿No te llegó el cobro?' });
    await sheet.waitFor();
    const activeOnOpen = await page.evaluate(() => {
      const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
      const active = document.activeElement;
      return {
        insideDialog: dialog ? dialog.contains(active) : false,
        label: active
          ? (active.getAttribute('aria-label') ?? active.textContent ?? '')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 60)
          : null,
        focusableInside: dialog
          ? dialog.querySelectorAll('a[href],button,[tabindex]:not([tabindex="-1"])').length
          : 0,
      };
    });
    const tabsInside = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      tabsInside.push(
        await page.evaluate(() => {
          const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
          const active = document.activeElement;
          return {
            insideDialog: dialog ? dialog.contains(active) : false,
            outsideIsBrowserUi: !active || active === document.body,
            label: active
              ? (active.getAttribute('aria-label') ?? active.textContent ?? '')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 60)
              : null,
          };
        }),
      );
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const closed = await page.evaluate(() => ({
      openDialogs: document.querySelectorAll('dialog[open]').length,
      active: document.activeElement
        ? (document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent ?? '')
            .trim()
            .slice(0, 60)
        : null,
    }));
    checks.keyboard.checkoutHelpSheet = {
      activeOnOpen,
      tabsInside,
      stopsOutsideDialog: tabsInside.filter((t) => !t.insideDialog).length,
      stopsOutsideToPageContent: tabsInside.filter((t) => !t.insideDialog && !t.outsideIsBrowserUi).length,
      closed,
    };
    await context.close();
  }

  // 5. Installability: Lighthouse 12 dropped the PWA category, so the manifest, the icons and the
  //    service worker are checked directly, including an offline shell load.
  {
    const manifestResponse = await fetch(`${BASE}/manifest.webmanifest`);
    const manifest = await manifestResponse.json();
    const iconChecks = [];
    for (const icon of manifest.icons ?? []) {
      const response = await fetch(new URL(icon.src, BASE));
      iconChecks.push({
        src: icon.src,
        purpose: icon.purpose,
        sizes: icon.sizes,
        status: response.status,
        contentType: response.headers.get('content-type'),
        bytes: (await response.arrayBuffer()).byteLength,
      });
    }
    const { context, page } = await openMobilePage(browser);
    await page.goto(`${BASE}/`);
    const registration = await page.evaluate(async () => {
      const ready = await navigator.serviceWorker.ready;
      const registration = ready.active ? ready : await navigator.serviceWorker.getRegistration();
      const active = ready.active;
      if (active && active.state !== 'activated') {
        await new Promise((resolve) => {
          const check = () => (active.state === 'activated' ? resolve() : setTimeout(check, 100));
          check();
        });
      }
      return {
        supported: 'serviceWorker' in navigator,
        scope: registration?.scope ?? null,
        activeState: ready.active?.state ?? null,
        scriptUrl: ready.active?.scriptURL ?? null,
        controller: !!navigator.serviceWorker.controller,
      };
    });
    await context.setOffline(true);
    await page.goto(`${BASE}/privacidad`);
    const offline = await page.evaluate(() => ({
      h1: [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()),
      bodyLength: document.body.innerText.length,
    }));
    await context.setOffline(false);
    await context.close();
    checks.installability = {
      manifestUrl: `${BASE}/manifest.webmanifest`,
      manifestStatus: manifestResponse.status,
      manifest,
      manifestChecks: {
        hasName: manifest.name === 'Al Tiro',
        hasShortName: manifest.short_name === 'Al Tiro',
        hasStartUrl: manifest.start_url === '/',
        displayStandalone: manifest.display === 'standalone',
        scope: manifest.scope,
        hasThemeColor: !!manifest.theme_color,
        hasBackgroundColor: !!manifest.background_color,
        lang: manifest.lang,
        description: !!manifest.description,
        any192: (manifest.icons ?? []).some((i) => i.sizes === '192x192' && i.purpose?.includes('any')),
        any512: (manifest.icons ?? []).some((i) => i.sizes === '512x512' && i.purpose?.includes('any')),
        maskable512: (manifest.icons ?? []).some(
          (i) => i.sizes === '512x512' && i.purpose?.includes('maskable'),
        ),
      },
      iconChecks,
      serviceWorker: registration,
      offlineShell: offline,
    };
    await context.close();
  }

  writeJson(join(OUT.checks, 'keyboard-installability.json'), checks);
  await browser.close();
  log('checks mode done');
}

// ---------------------------------------------------------------------------------------------
// Core Web Vitals: INP lab proxy plus LCP/CLS observers on the critical shopper journey
// ---------------------------------------------------------------------------------------------
/** Median of a numeric list (null when empty). */
const medianValue = (values) => median(values);

/** Nearest-rank percentile (p in 0..100) of a sorted copy of `values`. */
function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

async function runJourneyRun(runIndex) {
  const browser = await chromium.launch({ headless: true, args: CAMERA_FLAGS });
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  // The same CPU/network conditions as the Lighthouse mobile preset (4x CPU, Slow 4G).
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });

  await page.addInitScript(() => {
    window.__auditPerf = { events: [], lcp: [], shifts: [], cls: 0 };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__auditPerf.events.push({
          name: entry.name,
          startTime: entry.startTime,
          duration: entry.duration,
          processingStart: entry.processingStart,
          processingEnd: entry.processingEnd,
          interactionId: entry.interactionId,
          target: entry.target
            ? `${entry.target.tagName?.toLowerCase()}${entry.target.id ? `#${entry.target.id}` : ''}`
            : null,
        });
      }
    }).observe({ type: 'event', durationThreshold: 16, buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__auditPerf.lcp.push({
          startTime: entry.startTime,
          size: entry.size,
          element: entry.element
            ? `${entry.element.tagName?.toLowerCase()}.${String(entry.element.className).slice(0, 60)}`
            : null,
          url: entry.url ?? null,
        });
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.hadRecentInput) continue;
        window.__auditPerf.cls += entry.value;
        window.__auditPerf.shifts.push({ startTime: entry.startTime, value: entry.value });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });

  const loadAverage1mAtStart = round(os.loadavg()[0], 2);
  const steps = [];
  const step = async (label, action) => {
    const started = Date.now();
    await action();
    steps.push({ label, wallMs: Date.now() - started });
    await page.waitForTimeout(250);
  };

  await step('load store entry', () => page.goto(`${BASE}/s/demo`));
  await step('tap Empezar a escanear', () =>
    page.getByRole('button', { name: 'Empezar a escanear' }).click(),
  );
  await step('tap Escribir código', () =>
    page.getByRole('button', { name: 'Escribir código' }).first().click(),
  );
  await step('type barcode', async () => {
    await page.getByLabel('Número del código de barras').fill('7501055901425');
  });
  await step('tap Agregar producto', () => page.getByRole('button', { name: 'Agregar producto' }).click());
  await step('tap Ver carrito', () => page.getByRole('link', { name: 'Ver carrito' }).click());
  await step('tap Agregar uno (quantity)', () =>
    page
      .getByRole('group', { name: /Cantidad de Leche/ })
      .getByRole('button', { name: 'Agregar uno' })
      .click(),
  );
  await step('tap Pagar', () => page.getByRole('button', { name: /^Pagar \$/ }).click());
  await step('type phone', () => page.getByLabel('Tu número celular').fill('5512345678'));
  await step('tap Pagar con CoDi', () => page.getByRole('button', { name: /^Pagar \$.* con CoDi$/ }).click());
  await step('wait bank confirmation screen', () =>
    page.getByRole('heading', { level: 1, name: 'Acepta el cobro en tu banco' }).waitFor(),
  );
  await step('tap Aprobar pago', () => page.getByRole('button', { name: 'Aprobar pago' }).click());
  await step('wait receipt', () => page.waitForURL(/\/comprobante$/));
  await page.getByRole('heading', { level: 1, name: '¡Listo, al tiro!' }).waitFor();
  await page.waitForTimeout(500);

  const raw = await page.evaluate(() => window.__auditPerf);
  await context.close();
  await browser.close();

  const interactionLatencies = new Map();
  for (const event of raw.events) {
    if (!event.interactionId) continue;
    const current = interactionLatencies.get(event.interactionId) ?? 0;
    interactionLatencies.set(event.interactionId, Math.max(current, event.duration));
  }
  const latencies = [...interactionLatencies.entries()]
    .map(([interactionId, duration]) => ({ interactionId, duration }))
    .sort((a, b) => a.duration - b.duration);
  const durations = latencies.map((entry) => entry.duration);
  const lastLcp = raw.lcp.length > 0 ? raw.lcp[raw.lcp.length - 1] : null;
  const maxLcp = raw.lcp.reduce(
    (max, entry) => (max === null || entry.startTime > max.startTime ? entry : max),
    null,
  );
  return {
    run: runIndex,
    loadAverage1mAtStart,
    steps,
    interactions: latencies,
    eventEntries: raw.events,
    inpProxy: {
      interactionCount: latencies.length,
      p75: percentile(durations, 75),
      p98: percentile(durations, 98),
      max: durations.length > 0 ? durations[durations.length - 1] : null,
    },
    lcp: { last: lastLcp, max: maxLcp },
    cls: {
      total: raw.cls,
      largestShift: raw.shifts.sort((a, b) => b.value - a.value)[0] ?? null,
      shiftCount: raw.shifts.length,
    },
  };
}

async function modeCwv() {
  ensureDirs();
  const runs = [];
  for (let index = 0; index < 3; index++) {
    runs.push(await runJourneyRun(index + 1));
    log(
      `cwv run ${index + 1}: p98=${runs.at(-1).inpProxy.p98} lcp=${runs.at(-1).lcp.max?.startTime} cls=${runs.at(-1).cls.total}`,
    );
  }
  const p98s = runs.map((run) => run.inpProxy.p98).filter((value) => value !== null);
  const lcps = runs
    .map((run) => run.lcp.max?.startTime)
    .filter((value) => value !== undefined && value !== null);
  const clss = runs.map((run) => run.cls.total);
  const report = {
    measuredAt: today(),
    baseUrl: BASE,
    machine: {
      loadAverage1mAtStart: runs.map((run) => run.loadAverage1mAtStart),
      note: 'shared desktop: a contended machine only inflates these lab timings, so the median is conservative',
    },
    method:
      'Playwright Chromium at 360x780 with CDP CPU throttling 4x and Slow 4G network emulation (Lighthouse mobile preset values: 150 ms latency, 1.6 Mbps down, 750 kbps up). Three independent runs of the critical shopper journey; PerformanceObserver(event, durationThreshold 16) collects interaction latencies; INP is the p98 of the max event duration per interaction (lab proxy). LCP and CLS observers run for the same journey. This is lab data, not field data.',
    throttling: { cpuSlowdown: 4, network: 'Slow 4G (150 ms RTT, 1.6 Mbps down, 750 kbps up)' },
    runs,
    median: {
      p75: medianValue(runs.map((run) => run.inpProxy.p75)),
      p98: medianValue(p98s),
      max: medianValue(runs.map((run) => run.inpProxy.max)),
      lcpMs: medianValue(lcps),
      cls: medianValue(clss),
    },
    ranges: {
      p98: p98s.length > 0 ? [Math.min(...p98s), Math.max(...p98s)] : null,
      lcpMs: lcps.length > 0 ? [Math.min(...lcps), Math.max(...lcps)] : null,
      cls: [Math.min(...clss), Math.max(...clss)],
    },
  };
  writeJson(join(OUT.cwv, 'shopper-journey.json'), report);
  log('cwv mode done', JSON.stringify(report.median));
}

// ---------------------------------------------------------------------------------------------
// Lighthouse
// ---------------------------------------------------------------------------------------------
const CACHE_DIRS = [
  'Default/Cache',
  'Default/Code Cache',
  'Default/GPUCache',
  'Default/DawnGraphiteCache',
  'Default/DawnWebGPUCache',
  'Default/Service Worker',
  'GrShaderCache',
  'ShaderCache',
];

async function seedProfile(name) {
  const dir = join(PROFILES, name);
  rmSync(dir, { recursive: true, force: true });
  const context = await chromium.launchPersistentContext(dir, {
    headless: true,
    viewport: { width: 360, height: 780 },
    locale: 'es-MX',
    args: CAMERA_FLAGS,
  });
  const page = context.pages()[0] ?? (await context.newPage());
  await PROFILE_SEEDS[name](page);
  await page.waitForTimeout(500);
  // The shopper session and the merchant hint live in localStorage and survive a profile copy.
  // The merchant credential is an HttpOnly cookie: Chrome encrypts the cookie store with a key
  // tied to the launch profile, and a copied profile cannot decrypt it. Carry the cookie value
  // and send it with Lighthouse's `extraHeaders` instead (the hint alone does not authorize).
  const cookie = (await context.cookies()).find((entry) => entry.name === 'al_tiro_merchant');
  await context.close();
  log(`seeded profile ${name}${cookie ? ' (merchant cookie carried in extraHeaders)' : ''}`);
  return { dir, extraHeaders: cookie ? { Cookie: `al_tiro_merchant=${cookie.value}` } : null };
}

function makeRunProfile(seedDir) {
  const runDir = join(WORK, `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  cpSync(seedDir, runDir, { recursive: true });
  for (const dir of CACHE_DIRS) rmSync(join(runDir, dir), { recursive: true, force: true });
  for (const file of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
    rmSync(join(runDir, file), { force: true });
  }
  return runDir;
}

function trimLhr(lhr) {
  const interesting = new Set([
    'first-contentful-paint',
    'largest-contentful-paint',
    'total-blocking-time',
    'cumulative-layout-shift',
    'speed-index',
    'interactive',
    'total-byte-weight',
    'largest-contentful-paint-element',
    'render-blocking-resources',
    'document-title',
    'html-has-lang',
    'mainthread-work-breakdown',
    'bootup-time',
    'network-requests',
  ]);
  const audits = {};
  for (const [id, audit] of Object.entries(lhr.audits)) {
    const keep = {
      score: audit.score,
      scoreDisplayMode: audit.scoreDisplayMode,
      title: audit.title,
      displayValue: audit.displayValue,
      numericValue: audit.numericValue,
      numericUnit: audit.numericUnit,
    };
    const failed = audit.score !== null && audit.score < 1;
    if ((failed || interesting.has(id)) && audit.details) {
      const details = audit.details;
      keep.details =
        id === 'network-requests' && Array.isArray(details.items)
          ? { ...details, items: details.items.slice(0, 25) }
          : details;
    }
    audits[id] = keep;
  }
  return {
    lighthouseVersion: lhr.lighthouseVersion,
    requestedUrl: lhr.requestedUrl,
    finalDisplayedUrl: lhr.finalDisplayedUrl,
    fetchTime: lhr.fetchTime,
    userAgent: lhr.userAgent,
    environment: lhr.environment,
    configSettings: lhr.configSettings,
    categories: lhr.categories,
    runWarnings: lhr.runWarnings,
    audits,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)];
}

function lhrMetric(lhr, id) {
  const audit = lhr.audits[id];
  return audit?.numericValue ?? null;
}

async function runLighthouseOnProfile(chromePath, profile, url, port) {
  const lighthouseModule = await import('lighthouse');
  const lighthouse = lighthouseModule.default;
  const ChromeLauncher = await import('chrome-launcher');
  const runDir = makeRunProfile(profile.dir);
  const chrome = await ChromeLauncher.launch({
    chromePath,
    userDataDir: runDir,
    port,
    chromeFlags: [
      '--headless=new',
      ...CAMERA_FLAGS,
      '--no-first-run',
      '--hide-scrollbars',
      // Playwright writes cookies with the basic password store; launch Lighthouse's Chrome the
      // same way or the seeded HttpOnly merchant cookie cannot be decrypted and every merchant
      // screen silently redirects to the sign-in gate.
      '--password-store=basic',
    ],
    logLevel: 'error',
  });
  try {
    const result = await lighthouse(url, {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: LIGHTHOUSE_CATEGORIES,
      formFactor: 'mobile',
      disableStorageReset: true,
      maxWaitForLoad: 60_000,
      ...(profile.extraHeaders ? { extraHeaders: profile.extraHeaders } : {}),
    });
    if (!result?.lhr) throw new Error('Lighthouse returned no LHR');
    return result.lhr;
  } finally {
    await chrome.kill();
    rmSync(runDir, { recursive: true, force: true });
  }
}

async function modeLighthouse() {
  ensureDirs();
  const runsByProfile = {};
  const manifest = {
    measuredAt: today(),
    baseUrl: BASE,
    chromePath: CHROME_PATH,
    lighthouseVersion: null,
    node: process.version,
    screens: [],
  };

  // Seed only the profiles that a Lighthouse screen needs.
  const neededProfiles = [...new Set(SCREENS.filter((s) => s.lighthouse).map((s) => s.profile))];
  for (const profile of neededProfiles) {
    runsByProfile[profile] = await seedProfile(profile);
  }

  let port = 9410;
  for (const screen of SCREENS) {
    if (!screen.lighthouse) {
      manifest.screens.push({
        screen: screen.id,
        name: screen.name,
        path: screen.path,
        lighthouse: false,
        note: screen.note,
      });
      continue;
    }
    const runs = [];
    for (let index = 0; index < screen.lighthouse; index++) {
      const portForRun = port++;
      const started = Date.now();
      const loadAverage1m = round(os.loadavg()[0], 2);
      try {
        const lhr = await runLighthouseOnProfile(
          CHROME_PATH,
          runsByProfile[screen.profile],
          `${BASE}${screen.path}`,
          portForRun,
        );
        const trimmed = trimLhr(lhr);
        writeJson(join(OUT.lighthouse, `${screen.id}-run${index + 1}.json`), trimmed);
        runs.push({
          file: `${screen.id}-run${index + 1}.json`,
          performance: lhr.categories.performance?.score ?? null,
          accessibility: lhr.categories.accessibility?.score ?? null,
          bestPractices: lhr.categories['best-practices']?.score ?? null,
          fcpMs: lhrMetric(lhr, 'first-contentful-paint'),
          lcpMs: lhrMetric(lhr, 'largest-contentful-paint'),
          tbtMs: lhrMetric(lhr, 'total-blocking-time'),
          cls: lhrMetric(lhr, 'cumulative-layout-shift'),
          speedIndexMs: lhrMetric(lhr, 'speed-index'),
          interactiveMs: lhrMetric(lhr, 'interactive'),
          totalBytes: lhrMetric(lhr, 'total-byte-weight'),
          finalDisplayedUrl: lhr.finalDisplayedUrl,
          title: lhr.audits['document-title']?.displayValue ?? lhr.audits['document-title']?.title ?? null,
          runWarnings: lhr.runWarnings,
          loadAverage1m,
          durationMs: Date.now() - started,
        });
        if (!manifest.lighthouseVersion) manifest.lighthouseVersion = lhr.lighthouseVersion;
        log(
          `lighthouse ${screen.id} run ${index + 1}: perf=${runs.at(-1).performance} lcp=${runs.at(-1).lcpMs} tbt=${runs.at(-1).tbtMs}`,
        );
      } catch (error) {
        log(`lighthouse ${screen.id} run ${index + 1} FAILED: ${error.message}`);
        runs.push({ file: null, error: error.message, loadAverage1m });
      }
    }
    const ok = runs.filter((run) => run.file);
    const pick = (field) =>
      median(ok.map((run) => run[field]).filter((value) => value !== null && value !== undefined));
    manifest.screens.push({
      screen: screen.id,
      name: screen.name,
      path: screen.path,
      profile: screen.profile,
      runs,
      median: {
        performance: pick('performance'),
        accessibility: pick('accessibility'),
        bestPractices: pick('bestPractices'),
        fcpMs: pick('fcpMs'),
        lcpMs: pick('lcpMs'),
        tbtMs: pick('tbtMs'),
        cls: pick('cls'),
        speedIndexMs: pick('speedIndexMs'),
        interactiveMs: pick('interactiveMs'),
        totalBytes: pick('totalBytes'),
      },
      ranges: {
        performance:
          ok.length > 0
            ? [Math.min(...ok.map((r) => r.performance)), Math.max(...ok.map((r) => r.performance))]
            : null,
        lcpMs:
          ok.length > 0 ? [Math.min(...ok.map((r) => r.lcpMs)), Math.max(...ok.map((r) => r.lcpMs))] : null,
        tbtMs:
          ok.length > 0 ? [Math.min(...ok.map((r) => r.tbtMs)), Math.max(...ok.map((r) => r.tbtMs))] : null,
        cls: ok.length > 0 ? [Math.min(...ok.map((r) => r.cls)), Math.max(...ok.map((r) => r.cls))] : null,
      },
      loadAverage1m: ok.length > 0 ? ok.map((r) => r.loadAverage1m) : [],
    });
  }

  writeJson(join(OUT.lighthouse, 'summary.json'), manifest);
  log('lighthouse mode done');
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------
async function modeRecon() {
  const browser = await launchBrowser();
  for (const screen of SCREENS) {
    try {
      const { context, page } = await openScreen(browser, screen);
      const reached = await reachedExpected(page, screen);
      const info = await page.evaluate(() => ({
        url: location.pathname + location.search,
        feature: document.querySelector('[data-feature]')?.getAttribute('data-feature') ?? null,
        title: document.title,
        h1: [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()),
        bodySnippet: document.body.innerText.replace(/\s+/g, ' ').slice(0, 160),
      }));
      console.log(screen.id, 'reached=' + reached, JSON.stringify(info));
      await context.close();
    } catch (error) {
      console.log(screen.id, 'ERROR', error.message.split('\n')[0]);
    }
  }
  await browser.close();
}

const mode = process.argv[2];
const only = process.argv[3];
const filter = only ? SCREENS.filter((screen) => screen.id === only) : SCREENS;
if (only) SCREENS.splice(0, SCREENS.length, ...filter);

const MODES = {
  recon: modeRecon,
  axe: modeAxe,
  checks: modeChecks,
  cwv: modeCwv,
  lighthouse: modeLighthouse,
};
const run = MODES[mode];
if (!run) {
  console.error(`Unknown mode "${mode}". Use one of: ${Object.keys(MODES).join(', ')}`);
  process.exit(1);
}
await run();
