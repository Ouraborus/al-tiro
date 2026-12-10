import { describe, expect, it } from 'vitest';
import { esMX } from '../../i18n/es-MX';
import { PATHS } from '../paths';
import { ERROR_KINDS, apiError, appError, cameraError } from './app-error';
import { presentError, type PresentErrorOptions } from './present-error';

const options: PresentErrorOptions = {
  strings: esMX,
  route: '/pagar',
  at: new Date('2026-12-03T17:12:44.000Z'),
  online: true,
  userAgent: 'Chrome',
};

describe('presentError', () => {
  it('has wording, tone and an icon for every kind, so no failure is ever bare', () => {
    for (const kind of ERROR_KINDS) {
      const presentation = presentError(appError({ kind, code: 'test' }), options);
      expect(presentation.copy.title.length).toBeGreaterThan(0);
      expect(presentation.copy.body.length).toBeGreaterThan(0);
      expect(['danger', 'warning', 'info']).toContain(presentation.tone);
      expect(presentation.icon.length).toBeGreaterThan(0);
      expect(presentation.copy.title).toBe(esMX.errorSystem.fallback[kind].title);
    }
  });

  it('lets the screen’s own wording win over the shared fallback', () => {
    const presentation = presentError(apiError('store-not-found'), {
      ...options,
      copy: { title: 'No encontramos esta tienda', body: 'Pide ayuda al personal.', action: 'Ir al inicio' },
    });
    expect(presentation.copy.title).toBe('No encontramos esta tienda');
    // The screen label and the default recovery (home) travel together.
    expect(presentation.actions).toEqual([
      {
        label: 'Ir al inicio',
        recovery: { kind: 'navigate', path: PATHS.home },
        primary: true,
      },
    ]);
  });

  it('offers retry for a failure that can succeed again, with the shared label', () => {
    const presentation = presentError(apiError('network-unavailable'), options);
    expect(presentation.tone).toBe('info');
    expect(presentation.actions).toEqual([
      { label: esMX.errorSystem.recovery.retry, recovery: { kind: 'retry' }, primary: true },
    ]);
  });

  it('offers no dead-end button when retrying cannot help, only the support reference', () => {
    const presentation = presentError(apiError('store-not-connected'), options);
    expect(presentation.actions).toEqual([]);
    expect(presentation.reference).toMatch(/^ALT-/);
    expect(presentation.diagnostics).toContain('store-not-connected');
  });

  it('sends an ended visit to the entry, a merchant sign-in failure to /alta/acceso', () => {
    expect(presentError(apiError('session-expired'), options).actions).toEqual([
      {
        label: esMX.errorSystem.fallback['expired-visit'].action ?? '',
        recovery: { kind: 'navigate', path: PATHS.home },
        primary: true,
      },
    ]);
    expect(presentError(apiError('unauthorized'), options).actions).toEqual([
      {
        label: esMX.errorSystem.fallback.auth.action ?? '',
        recovery: { kind: 'navigate', path: PATHS.merchantAuth },
        primary: true,
      },
    ]);
  });

  it('puts the receipt first for a paid visit, with a new purchase next (#292)', () => {
    const presentation = presentError(apiError('visit-completed', 409), options);
    expect(presentation.tone).toBe('info');
    expect(presentation.copy.title).toBe('Esta compra ya está pagada');
    expect(presentation.actions).toEqual([
      {
        label: esMX.errorSystem.fallback['visit-paid'].action,
        recovery: { kind: 'navigate', path: PATHS.receipt },
        primary: true,
      },
      {
        label: esMX.errorSystem.fallback['visit-paid'].startOver,
        recovery: { kind: 'navigate', path: PATHS.home },
        primary: false,
      },
    ]);
  });

  it('lets the screen decide the way out and its label', () => {
    const presentation = presentError(apiError('cart-locked'), {
      ...options,
      copy: { title: 'Tienes un pago en curso', body: 'Termina o cancela el pago.', action: 'Ir al pago' },
      recovery: { kind: 'navigate', path: PATHS.checkout },
    });
    expect(presentation.actions).toEqual([
      { label: 'Ir al pago', recovery: { kind: 'navigate', path: PATHS.checkout }, primary: true },
    ]);
  });

  it('accepts a full action list (the last-resort screen offers retry and home)', () => {
    const presentation = presentError(appError({ kind: 'bug', code: 'unexpected' }), {
      ...options,
      actions: [
        { label: 'Intentar de nuevo', recovery: { kind: 'retry' }, primary: true },
        {
          label: 'Ir al inicio',
          recovery: { kind: 'navigate', path: PATHS.home },
          primary: false,
          hard: true,
        },
      ],
    });
    expect(presentation.actions).toHaveLength(2);
    expect(presentation.tone).toBe('danger');
  });

  it('lets the context soften the tone (another app holding the camera is not a red error)', () => {
    const presentation = presentError(cameraError('unavailable'), { ...options, tone: 'warning' });
    expect(presentation.tone).toBe('warning');
    // Without the override the kind decides: a device problem is a danger by default.
    expect(presentError(cameraError('unavailable'), options).tone).toBe('danger');
  });

  it('carries the API request id and the real wait of a rate limit (#171)', () => {
    const limited = presentError(
      apiError('rate-limited', 429, { requestId: 'req-abc', retryAfterSeconds: 120 }),
      options,
    );
    expect(limited.requestId).toBe('req-abc');
    expect(limited.wait).toBe(esMX.errorSystem.retryAfter(120));
    expect(limited.diagnostics).toContain('Solicitud: req-abc');

    const offline = presentError(apiError('network-unavailable'), options);
    expect(offline.requestId).toBeNull();
    expect(offline.wait).toBeNull();
  });

  it('carries the reference and the diagnosis of this exact failure', () => {
    const error = apiError('payment-provider-unavailable', 503);
    const presentation = presentError(error, options);
    expect(presentation.reference).toMatch(/^ALT-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(presentation.diagnostics).toContain(`Código: ${presentation.reference}`);
    expect(presentation.diagnostics).toContain('HTTP: 503');
    expect(presentation.diagnostics).toContain('Pantalla: /pagar');
  });

  it('uses the screen path with no query values in the diagnosis', () => {
    const presentation = presentError(apiError('internal-error'), {
      ...options,
      route: '/panel?tienda=store-1',
    });
    expect(presentation.diagnostics).toContain('Pantalla: /panel');
    expect(presentation.diagnostics).not.toContain('store-1');
  });
});
