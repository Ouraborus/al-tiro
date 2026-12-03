import { buildOpenApiDocument } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import { client, startTestServer } from './support.js';

/**
 * Path parameter values for the smoke request. They do not need to exist: a mounted route answers
 * its own error (`session-not-found`, `validation-failed`…), which is what proves it is mounted.
 * Only the fallback "No such endpoint" means a router is missing.
 */
const PARAMS: Readonly<Record<string, string>> = {
  storeId: 'store-demo',
  sessionId: 'session-smoke',
  checkoutId: 'checkout-smoke',
  receiptId: 'receipt-smoke',
  productId: 'product-smoke',
  paymentRequestId: 'pr-smoke',
};

const concrete = (path: string): string =>
  path.replace(/\{(\w+)\}/g, (_match, name: string) => PARAMS[name] ?? 'smoke');

describe('every OpenAPI path is mounted (#184)', () => {
  it(
    'answers each documented method with something other than the unknown-endpoint fallback',
    { timeout: 30_000 },
    async () => {
      const server = await startTestServer();
      try {
        const http = client(server.baseUrl);
        const document = buildOpenApiDocument() as {
          paths: Record<string, Record<string, unknown>>;
        };
        const routes = Object.entries(document.paths).flatMap(([path, operations]) =>
          Object.keys(operations).map((method) => ({ path, method: method.toUpperCase() })),
        );
        expect(routes.length).toBeGreaterThan(20);

        const unmounted: string[] = [];
        for (const { path, method } of routes) {
          const url = concrete(path);
          const request =
            method === 'GET'
              ? http.get(url)
              : method === 'DELETE'
                ? http.delete(url)
                : method === 'POST'
                  ? http.post(url, {})
                  : method === 'PUT'
                    ? http.put(url, {})
                    : http.patch(url, {});
          const response = await request;
          const fallback =
            response.status === 404 &&
            (response.body as { error?: { message?: string } } | null)?.error?.message === 'No such endpoint';
          if (fallback) unmounted.push(`${method} ${path}`);
        }
        expect(unmounted).toEqual([]);
      } finally {
        await server.stop();
      }
    },
  );
});
