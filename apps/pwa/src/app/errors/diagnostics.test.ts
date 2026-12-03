import { describe, expect, it } from 'vitest';
import { esMX } from '../../i18n/es-MX';
import { apiError, appError } from './app-error';
import { diagnosticsFor, screenPath, type DiagnosticsLabels } from './diagnostics';

const labels: DiagnosticsLabels = esMX.errorSystem.diagnostics;

const build = (overrides: Partial<Parameters<typeof diagnosticsFor>[0]> = {}) =>
  diagnosticsFor({
    reference: 'ALT-7K3F2',
    at: new Date('2026-12-03T17:12:44.000Z'),
    route: '/pagar',
    error: apiError('payment-provider-unavailable', 503),
    online: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0',
    labels,
    ...overrides,
  });

describe('screenPath', () => {
  it('keeps the path and drops the query string, the fragment and unsafe characters', () => {
    expect(screenPath('/pagar?session=abc&phone=5512345678')).toBe('/pagar');
    expect(screenPath('/carrito#top')).toBe('/carrito');
    expect(screenPath('https://app.altiro.mx/s/demo?from=qr')).toBe('/s/demo');
    expect(screenPath('/panel?tienda=store-1')).toBe('/panel');
    expect(screenPath('/s/<script>')).toBe('/s/3Cscript3E');
  });

  it('falls back to the root for empty or unparseable values', () => {
    expect(screenPath('')).toBe('/');
    expect(screenPath('/' + 'a'.repeat(500))).toHaveLength(120);
  });
});

describe('diagnosticsFor', () => {
  it('carries what support needs to find the failure', () => {
    const text = build();
    expect(text).toContain('Código: ALT-7K3F2');
    expect(text).toContain('Cuándo: 2026-12-03T17:12:44.000Z');
    expect(text).toContain('Pantalla: /pagar');
    expect(text).toContain('Error: payment-provider-unavailable · tipo unavailable');
    expect(text).toContain('HTTP: 503');
    expect(text).toContain('Conexión: en línea');
    expect(text).toContain('Navegador: Mozilla/5.0');
  });

  it('never copies personal data or credentials', () => {
    const text = diagnosticsFor({
      reference: 'ALT-7K3F2',
      at: new Date('2026-12-03T17:12:44.000Z'),
      route: '/pagar?session=session-secret&phone=5512345678&token=bearer-secret',
      error: appError({ kind: 'bug', code: 'unexpected', detail: 'Error: 5512345678' }),
      online: false,
      userAgent: 'Chrome',
      labels,
    });
    expect(text).not.toContain('session-secret');
    expect(text).not.toContain('5512345678');
    expect(text).not.toContain('bearer-secret');
    // The developer detail is for logs only, even when it accidentally contains data.
    expect(text).not.toContain('x is undefined');
    expect(text).not.toContain('Error: 5512345678');
  });

  it('omits the status when there was no response, and the browser when unknown', () => {
    const text = build({ error: apiError('network-unavailable'), online: false, userAgent: '' });
    expect(text).not.toContain('HTTP:');
    expect(text).not.toContain('Navegador:');
    expect(text).toContain('Conexión: sin conexión');
  });

  it('includes the API request id when the server answered (#171)', () => {
    const text = build({
      error: apiError('internal-error', 500, { requestId: 'req-9f2' }),
    });
    expect(text).toContain('Solicitud: req-9f2');
    // No server id: the client reference is the only handle and no empty line is written.
    expect(build()).not.toContain('Solicitud:');
  });

  it('cannot be broken by line breaks in the user agent', () => {
    const text = build({ userAgent: 'Chrome\r\nCódigo: FORGED' });
    expect(text.split('\n')).toHaveLength(8);
    expect(text).toContain('Navegador: Chrome Código: FORGED');
  });
});
