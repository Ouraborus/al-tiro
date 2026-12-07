#!/usr/bin/env node
/**
 * Matched-A/B runner for #263: entry CSS as a linked file vs inlined into `index.html`.
 *
 * Evidence tooling, not application code. It runs the same Lighthouse profile as
 * `docs/evidence/audit-harness.mjs` on the landing screen and writes trimmed LHRs plus `meta.json`
 * (per-run load average, FCP, LCP, TBT, LCP element). The server must already be running on
 * `http://localhost:3000` with `PWA_DIST_PATH=apps/pwa/dist`; build each side of the comparison
 * first (with and without `inlineEntryCss` in `apps/pwa/vite.config.ts`).
 *
 * Usage: node docs/evidence/lighthouse-ab/run-ab.mjs <out-dir> [blocked-url-patterns] [runs]
 * Extra tooling, without touching the lockfile:
 *   npm i --no-save --package-lock=false lighthouse@12.8.2
 */
import lighthouse from 'lighthouse';
import * as ChromeLauncher from 'chrome-launcher';
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';

const outDir = process.argv[2];
const blocked = process.argv[3] ? process.argv[3].split(',') : [];
const count = Number(process.argv[4] ?? 3);
mkdirSync(outDir, { recursive: true });

const INTERESTING = new Set([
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

function trimLhr(lhr) {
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
    if ((failed || INTERESTING.has(id)) && audit.details) {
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

const meta = { url: 'http://localhost:3000/', blockedUrlPatterns: blocked, runs: [] };
for (let index = 0; index < count; index++) {
  const chrome = await ChromeLauncher.launch({
    chromePath: chromium.executablePath(),
    port: 9820 + index * 10,
    chromeFlags: ['--headless=new', '--no-first-run', '--hide-scrollbars', '--password-store=basic'],
    logLevel: 'error',
  });
  try {
    const loadAverage1m = Math.round(os.loadavg()[0] * 100) / 100;
    const result = await lighthouse('http://localhost:3000/', {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: ['performance', 'accessibility', 'best-practices'],
      formFactor: 'mobile',
      disableStorageReset: true,
      maxWaitForLoad: 60_000,
      ...(blocked.length ? { blockedUrlPatterns: blocked } : {}),
    });
    const { lhr } = result;
    writeFileSync(`${outDir}/run${index + 1}.json`, JSON.stringify(trimLhr(lhr), null, 1));
    meta.runs.push({
      file: `run${index + 1}.json`,
      loadAverage1m,
      performance: lhr.categories.performance.score,
      fcpMs: lhr.audits['first-contentful-paint'].numericValue,
      lcpMs: lhr.audits['largest-contentful-paint'].numericValue,
      tbtMs: lhr.audits['total-blocking-time'].numericValue,
      lcpElement:
        lhr.audits['largest-contentful-paint-element']?.details?.items?.[0]?.items?.[0]?.node?.snippet ??
        null,
    });
    console.log(index + 1, meta.runs.at(-1));
  } finally {
    await chrome.kill();
  }
}
writeFileSync(`${outDir}/meta.json`, JSON.stringify(meta, null, 1));
