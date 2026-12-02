import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ENDPOINTS, type Endpoint } from './endpoints.js';
import { buildOpenApiDocument, statusForError } from './openapi.js';
import { ERROR_CODES } from './schemas/errors.js';

const committed = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/api/openapi.json');

describe('OpenAPI document', () => {
  const document = buildOpenApiDocument() as {
    paths: Record<string, Record<string, { operationId: string }>>;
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

  it('maps every error code to a 4xx/5xx status', () => {
    for (const code of ERROR_CODES) {
      expect(statusForError(code)).toBeGreaterThanOrEqual(400);
    }
    expect(statusForError('session-not-found')).toBe(404);
    expect(statusForError('payment-provider-unavailable')).toBe(503);
    expect(statusForError('internal-error')).toBe(500);
  });
});
