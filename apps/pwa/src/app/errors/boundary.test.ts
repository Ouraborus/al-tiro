import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import type { AppError } from './app-error';
import { installErrorBoundary, type ErrorBoundary } from './boundary';

beforeAll(() => defineElements());

const AT = new Date('2026-12-03T17:12:44.000Z');

/** The boundary remembers its failure, so every test installs and removes one. */
let boundary: ErrorBoundary | null = null;
const root = () => {
  const element = document.createElement('main');
  element.id = 'app';
  document.body.replaceChildren(element);
  return element;
};

const install = (overrides: Partial<Parameters<typeof installErrorBoundary>[0]> = {}) => {
  boundary = installErrorBoundary({
    win: window,
    root: root(),
    strings: esMX,
    now: () => AT,
    userAgent: 'Chrome',
    ...overrides,
  });
  return boundary;
};

afterEach(() => {
  boundary?.stop();
  boundary = null;
  history.replaceState(null, '', '/');
  document.title = '';
  document.body.replaceChildren();
});

describe('installErrorBoundary', () => {
  it('replaces the app with the last-resort screen when a script throws', () => {
    const onCrash = vi.fn();
    install({ onCrash });

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('boom'), message: 'boom' }));

    const state = document.querySelector('#app at-error-state');
    expect(state).not.toBeNull();
    expect(state?.querySelector('h1')?.textContent).toBe(esMX.errorSystem.lastResort.title);
    expect(state?.querySelector('h1')).toBe(document.activeElement);
    expect(document.title).toBe(`${esMX.errorSystem.lastResort.title} · Al Tiro`);
    expect(onCrash).toHaveBeenCalledWith(expect.objectContaining<Partial<AppError>>({ kind: 'bug' }));
  });

  it('offers retry, a full page home and the diagnosis', () => {
    const reload = vi.fn();
    const copy = vi.fn(async () => true);
    install({ reload, copy });
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('boom') }));

    const retry = [...document.querySelectorAll('#app button')].find(
      (candidate) => candidate.textContent === esMX.errorSystem.lastResort.retry,
    );
    retry?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(reload).toHaveBeenCalledTimes(1);

    // A broken shell must not intercept the way home: the link does a full page load.
    const home = [...document.querySelectorAll('#app a')].find(
      (candidate) => candidate.textContent === esMX.errorSystem.lastResort.home,
    );
    expect(home?.getAttribute('href')).toBe('/tiendas');
    expect(home?.getAttribute('data-router')).toBe('off');

    const copyButton = [...document.querySelectorAll('#app button')].find(
      (candidate) => candidate.textContent === esMX.errorSystem.support.copy,
    );
    copyButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(copy).toHaveBeenCalledWith(expect.stringContaining(esMX.errorSystem.diagnostics.header));
  });

  it('shows one failure only: after a crash the shell is not trusted for more', () => {
    const onCrash = vi.fn();
    install({ onCrash });
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('first') }));
    const firstHeading = document.querySelector('#app h1')?.textContent;
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('second') }));
    expect(document.querySelectorAll('#app at-error-state')).toHaveLength(1);
    expect(document.querySelector('#app h1')?.textContent).toBe(firstHeading);
    expect(onCrash).toHaveBeenCalledTimes(1);
  });

  it('catches unhandled rejections', () => {
    install();
    const event = Object.assign(new Event('unhandledrejection'), {
      reason: new Error('rejected'),
    });
    window.dispatchEvent(event);
    expect(document.querySelector('#app h1')?.textContent).toBe(esMX.errorSystem.lastResort.title);
  });

  it('survives a cross-origin script error with no error object', () => {
    install();
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    expect(document.querySelector('#app h1')?.textContent).toBe(esMX.errorSystem.lastResort.title);
  });

  it('stops listening after stop()', () => {
    const onCrash = vi.fn();
    const installed = install({ onCrash });
    installed.stop();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('after stop') }));
    expect(document.querySelector('#app at-error-state')).toBeNull();
    expect(onCrash).not.toHaveBeenCalled();
  });
});
