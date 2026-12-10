import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { esMX } from '../../i18n/es-MX';
import { PATHS } from '../paths';
import { defineElements } from '../../ui';
import { apiError, appError } from './app-error';
import { presentError, type ErrorPresentation } from './present-error';
import { renderErrorState } from './render-error';

beforeAll(() => defineElements());
afterEach(() => {
  document.body.replaceChildren();
});

const present = (
  error = apiError('network-unavailable'),
  overrides: Partial<Parameters<typeof presentError>[1]> = {},
): ErrorPresentation =>
  presentError(error, {
    strings: esMX,
    route: '/pagar',
    at: new Date('2026-12-03T17:12:44.000Z'),
    online: false,
    userAgent: 'Chrome',
    ...overrides,
  });

const button = (root: HTMLElement, label: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll('button')].find((candidate) => candidate.textContent === label);
  if (!found) throw new Error(`No button "${label}"`);
  return found;
};

describe('renderErrorState', () => {
  it('renders the shared primitive with the presentation copy, tone and reference', () => {
    const state = renderErrorState(present(), {}, { headingLevel: 1 });
    document.body.append(state);

    expect(state.tagName.toLowerCase()).toBe('at-error-state');
    expect(state.getAttribute('heading')).toBe(esMX.errorSystem.fallback.offline.title);
    expect(state.getAttribute('body')).toBe(esMX.errorSystem.fallback.offline.body);
    expect(state.getAttribute('tone')).toBe('info');
    expect(state.getAttribute('heading-level')).toBe('1');
    expect(state.querySelector('h1')?.textContent).toBe(esMX.errorSystem.fallback.offline.title);
    expect(state.textContent).toContain('Código de referencia: ALT-');
    expect(state.getAttribute('role')).toBe('alert');
  });

  it('shows the API request id next to the reference, and the real wait of a rate limit', () => {
    const presentation = present(
      apiError('rate-limited', 429, { requestId: 'req-7', retryAfterSeconds: 45 }),
    );
    const state = renderErrorState(presentation, {}, { headingLevel: 1 });
    document.body.append(state);

    expect(state.querySelector('.at-error__reference')?.textContent).toContain('Código de referencia: ALT-');
    expect(state.querySelector('.at-error__reference')?.textContent).toContain('Solicitud: req-7');
    expect(state.querySelector('.at-error__wait')?.textContent).toBe(esMX.errorSystem.retryAfter(45));
  });

  it('renders a retry action as a button that calls the handler', () => {
    const onRetry = vi.fn();
    const state = renderErrorState(present(), { onRetry });
    document.body.append(state);

    button(state, esMX.errorSystem.recovery.retry).click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('retries by itself when the device reconnects', () => {
    const onRetry = vi.fn();
    const state = renderErrorState(present(), { onRetry }, { retryOnOnline: true });
    document.body.append(state);

    window.dispatchEvent(new Event('online'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders a navigation action as a real link, with a client-side handler when given', () => {
    const onNavigate = vi.fn();
    const state = renderErrorState(
      present(appError({ kind: 'expired-visit', code: 'visit-ended' }), {
        copy: { title: 'Tu visita terminó', body: 'Vuelve a entrar.', action: 'Volver a la entrada' },
      }),
      { onNavigate },
      { headingLevel: 1 },
    );
    document.body.append(state);

    const link = [...state.querySelectorAll('a')].find(
      (candidate) => candidate.textContent === 'Volver a la entrada',
    );
    expect(link?.getAttribute('href')).toBe('/tiendas');
    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(onNavigate).toHaveBeenCalledWith('/tiendas');
  });

  it('does a full page load for a hard action (the shell may be broken)', () => {
    const state = renderErrorState(
      present(appError({ kind: 'bug', code: 'unexpected' }), {
        actions: [
          { label: 'Intentar de nuevo', recovery: { kind: 'retry' }, primary: true },
          {
            label: 'Ir al inicio',
            recovery: { kind: 'navigate', path: PATHS.home },
            primary: false,
            hard: true,
          },
        ],
      }),
      {},
      { headingLevel: 1 },
    );
    document.body.append(state);

    const home = [...state.querySelectorAll('a')].find(
      (candidate) => candidate.textContent === 'Ir al inicio',
    );
    expect(home?.getAttribute('href')).toBe('/tiendas');
    expect(home?.getAttribute('data-router')).toBe('off');
  });

  it('copies the diagnosis and tells assistive technology the outcome', async () => {
    const copy = vi.fn(async () => true);
    const presentation = present();
    const state = renderErrorState(presentation, { copy });
    document.body.append(state);

    button(state, esMX.errorSystem.support.copy).click();
    await vi.waitFor(() =>
      expect(button(state, esMX.errorSystem.support.copied)).toBeInstanceOf(HTMLButtonElement),
    );
    expect(copy).toHaveBeenCalledWith(presentation.diagnostics);

    const status = state.querySelector('[role="status"]');
    expect(status?.textContent).toBe(esMX.errorSystem.support.copied);
  });

  it('keeps the reference usable when copying fails', async () => {
    const state = renderErrorState(present(), { copy: async () => false });
    document.body.append(state);

    button(state, esMX.errorSystem.support.copy).click();
    await vi.waitFor(() =>
      expect(state.querySelector('[role="status"]')?.textContent).toBe(esMX.errorSystem.support.copyFailed),
    );
    expect(state.textContent).toContain('Código de referencia: ALT-');
  });

  it('can hide the support block (e.g. an inline field error)', () => {
    const state = renderErrorState(present(), {}, { showSupport: false });
    document.body.append(state);
    expect(state.textContent).not.toContain(esMX.errorSystem.support.copy);
    expect(state.querySelector('.at-error__reference')).toBeNull();
  });
});
