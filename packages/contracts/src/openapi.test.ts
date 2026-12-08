import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ENDPOINTS, type Endpoint } from './endpoints.js';
import { buildOpenApiDocument, statusForError } from './openapi.js';
import { ERROR_CODES } from './schemas/errors.js';
import { MERCHANT_CSRF_HEADER } from './schemas/merchant.js';

const committed = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/api/openapi.json');

interface DocumentedOperation {
  readonly operationId: string;
  readonly tags: string[];
  readonly security?: unknown[];
  readonly parameters?: { readonly name: string; readonly in: string }[];
}

describe('OpenAPI document', () => {
  const document = buildOpenApiDocument() as {
    paths: Record<string, Record<string, DocumentedOperation>>;
    tags: { name: string }[];
  };
  const operation = (path: string, method: 'get' | 'post' | 'put' | 'patch' | 'delete') => {
    const found = document.paths[path]?.[method];
    if (!found) throw new Error(`missing operation ${method.toUpperCase()} ${path}`);
    return found;
  };

  it('is in sync with the committed docs/api/openapi.json (run `npm run openapi`)', () => {
    expect(JSON.parse(readFileSync(committed, 'utf8'))).toEqual(document);
  });

  it('has one operation per endpoint, with unique method + path', () => {
    const operations = Object.values(document.paths).flatMap((methods) => Object.values(methods));
    expect(operations.map((o) => o.operationId).sort()).toEqual(Object.keys(ENDPOINTS).sort());
    const keys = (Object.values(ENDPOINTS) as Endpoint[]).map((e) => `${e.method} ${e.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('only uses versioned paths', () => {
    for (const path of Object.keys(document.paths)) expect(path).toMatch(/^\/v1\//);
  });

  it('documents the query parameters an endpoint declares', () => {
    const metrics = (
      document.paths['/v1/merchant/metrics'] as unknown as {
        get: { parameters: { name: string; in: string; required: boolean }[] };
      }
    ).get;
    expect(metrics.parameters).toEqual([
      expect.objectContaining({ name: 'storeId', in: 'query', required: true }),
      expect.objectContaining({ name: 'from', in: 'query', required: true }),
      expect.objectContaining({ name: 'to', in: 'query', required: true }),
    ]);
  });

  it('documents no credentials on the anonymous sign-up and sign-in operations', () => {
    // These are how a credential is obtained: documenting the cookie or the CSRF header would
    // imply a caller must already be signed in. There is no separate staff sign-in: the reviewer
    // signs in through the one merchant login like every other role (ADR-0020).
    for (const [path, method] of [
      ['/v1/merchant/accounts', 'post'],
      ['/v1/merchant/sessions', 'post'],
      ['/v1/merchant/sessions/google', 'post'],
    ] as const) {
      const anonymous = operation(path, method);
      expect(anonymous.security, `${method.toUpperCase()} ${path}`).toBeUndefined();
      expect(
        (anonymous.parameters ?? []).map((parameter) => parameter.name),
        `${method.toUpperCase()} ${path}`,
      ).not.toContain(MERCHANT_CSRF_HEADER);
    }
  });

  it('keeps the security block and the CSRF header on the authenticated operations', () => {
    // A bearer or cookie session is required: every one of them documents both transports.
    for (const [path, method] of [
      ['/v1/merchant/stores', 'get'],
      ['/v1/staff/checks', 'get'],
      ['/v1/admin/overview', 'get'],
    ] as const) {
      expect(operation(path, method).security, `${method.toUpperCase()} ${path}`).toEqual([
        { bearerAuth: [] },
        { cookieAuth: [] },
      ]);
    }
    // A cookie-sourced mutation keeps the anti-CSRF header.
    for (const [path, method] of [
      ['/v1/stores', 'post'],
      ['/v1/staff/receipts/verify', 'post'],
    ] as const) {
      expect(
        (operation(path, method).parameters ?? []).map((parameter) => parameter.name),
        `${method.toUpperCase()} ${path}`,
      ).toContain(MERCHANT_CSRF_HEADER);
    }
  });

  it('documents the admin tag', () => {
    expect(document.tags.map((tag) => tag.name)).toContain('admin');
  });

  it('maps every error code to a 4xx/5xx status', () => {
    for (const code of ERROR_CODES) {
      expect(statusForError(code)).toBeGreaterThanOrEqual(400);
    }
    expect(statusForError('session-not-found')).toBe(404);
    expect(statusForError('payment-provider-unavailable')).toBe(503);
    expect(statusForError('internal-error')).toBe(500);
  });
});
