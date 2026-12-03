/* eslint-disable no-undef -- one-off documentation helper, not app code. */
/*
 * Screenshot capture for the visual refinement proposal. NOT production code.
 *
 * Kept outside the app's lint and type gates on purpose: it is a one-off documentation helper.
 *
 * Run from the repository root (uses the repo's existing Playwright install, adds no package):
 *
 *   node docs/proposals/ui-refresh/shoot.mjs
 *
 * Writes PNGs next to this file:
 *   - store entry frames at exactly 360 x 780, light and dark
 *   - component stages at 360 px, before and after
 *   - the component sheet and the whole board, light and dark
 */
import { createRequire } from 'node:module';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outFile = (name) => path.join(here, name);
const pageUrl = pathToFileURL(path.join(here, 'index.html')).href;

const require = createRequire(path.join(process.cwd(), 'package.json'));
const { chromium } = require('playwright');

/**
 * Launch the repo's Playwright. If the installed Playwright expects a newer browser build than
 * the machine has cached (a common local mismatch), reuse the newest cached Chromium instead of
 * downloading anything.
 */
async function launchChromium() {
  const args = ['--allow-file-access-from-files'];
  const override = process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE'];
  if (override) return chromium.launch({ args, executablePath: override });
  try {
    return await chromium.launch({ args });
  } catch (error) {
    const cache = path.join(homedir(), 'Library', 'Caches', 'ms-playwright');
    const candidates = [];
    if (existsSync(cache)) {
      for (const entry of readdirSync(cache).sort().reverse()) {
        candidates.push(
          path.join(cache, entry, 'chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
          path.join(cache, entry, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
          path.join(
            cache,
            entry,
            'chrome-mac-x64',
            'Google Chrome for Testing.app',
            'Contents',
            'MacOS',
            'Google Chrome for Testing',
          ),
          path.join(
            cache,
            entry,
            'chrome-mac-arm64',
            'Google Chrome for Testing.app',
            'Contents',
            'MacOS',
            'Google Chrome for Testing',
          ),
        );
      }
    }
    const executablePath = candidates.find((candidate) => existsSync(candidate));
    if (!executablePath) throw error;
    console.warn(`Using cached Chromium: ${executablePath}`);
    return chromium.launch({ args, executablePath });
  }
}

/** Screen frames: element, light file, dark file (null skips dark). */
const FRAMES = [
  ['entry-welcome-current', 'store-entry-before-360.png', 'store-entry-before-360-dark.png'],
  ['entry-welcome-proposed', 'store-entry-after-360.png', 'store-entry-after-360-dark.png'],
  ['entry-resume-current', 'store-entry-resume-before-360.png', null],
  ['entry-resume-proposed', 'store-entry-resume-after-360.png', null],
];

/** Component stages: element, light file, dark file (null skips dark). */
const COMPONENTS = [
  ['row', 'row', true],
  ['dock', 'dock', true],
  ['ticket', 'ticket', true],
  ['buttons', 'buttons', false],
  ['empty', 'empty', false],
  ['badge', 'badge', true],
  ['sheet', 'sheet', false],
];

const problems = [];

async function openBoard(browser, { width, height, scale }) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: scale,
  });
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  await page.goto(pageUrl, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(250);
  return page;
}

const browser = await launchChromium();

// 360 x 780 frames and 360 wide stages, captured at 2x for readable type.
const framesPage = await openBoard(browser, { width: 1440, height: 1000, scale: 2 });

await framesPage.evaluate(() => window.__boardSetTheme('light'));
await framesPage.waitForTimeout(150);
for (const [shot, light, dark] of FRAMES) {
  await framesPage.locator(`[data-shot="${shot}"]`).screenshot({ path: outFile(light) });
  if (!dark) continue;
}
for (const [shot, name, hasDark] of COMPONENTS) {
  await framesPage
    .locator(`[data-shot="${shot}-current"]`)
    .screenshot({ path: outFile(`${name}-before-360.png`) });
  await framesPage
    .locator(`[data-shot="${shot}-proposed"]`)
    .screenshot({ path: outFile(`${name}-after-360.png`) });
  if (!hasDark) continue;
}

await framesPage.evaluate(() => window.__boardSetTheme('dark'));
await framesPage.waitForTimeout(150);
for (const [shot, , dark] of FRAMES) {
  if (!dark) continue;
  await framesPage.locator(`[data-shot="${shot}"]`).screenshot({ path: outFile(dark) });
}
for (const [shot, name, hasDark] of COMPONENTS) {
  if (!hasDark) continue;
  await framesPage
    .locator(`[data-shot="${shot}-current"]`)
    .screenshot({ path: outFile(`${name}-before-360-dark.png`) });
  await framesPage
    .locator(`[data-shot="${shot}-proposed"]`)
    .screenshot({ path: outFile(`${name}-after-360-dark.png`) });
}

// The presentation page and its component sheet, 1x so the PNG stays light.
const boardPage = await openBoard(browser, { width: 1440, height: 1000, scale: 1 });
// A full-page capture would paint the sticky header wherever the viewport ends up; unpin it
// for the board PNGs only (the live page keeps it sticky).
await boardPage.addStyleTag({ content: 'header.board-top { position: static !important; }' });

await boardPage.evaluate(() => window.__boardSetTheme('light'));
await boardPage.waitForTimeout(150);
await boardPage.locator('#components').screenshot({ path: outFile('components-before-after.png') });
await boardPage.screenshot({ path: outFile('board-light.png'), fullPage: true });

await boardPage.evaluate(() => window.__boardSetTheme('dark'));
await boardPage.waitForTimeout(150);
await boardPage.screenshot({ path: outFile('board-dark.png'), fullPage: true });

await browser.close();

if (problems.length > 0) {
  console.error('Board reported problems:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exitCode = 1;
} else {
  console.log('Captured proposal screenshots with no console errors.');
}
