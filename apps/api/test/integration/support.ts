import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { Express } from 'express';
import { ErrorDto } from '@al-tiro/contracts';
import { Barcode, Money, createProduct, gs1CheckDigit, productId, type Product } from '@al-tiro/domain';
import { BARCODES, FixedClock, SequentialIds } from '@al-tiro/testing';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { composeApp, type ComposedApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { DEMO_STORE } from '../../src/main/demo-store.js';

/** The contract error code of a response body. */ export const errorCode = (body: unknown): string =>
  ErrorDto.parse(body).error.code;

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

const product = (id: string, name: string, barcode: string, centavos: number): Product =>
  unwrap(
    createProduct({
      id: productId(id),
      storeId: DEMO_STORE.id,
      name,
      barcode: unwrap(Barcode.parse(barcode)),
      pricing: { kind: 'unit', price: Money.of(centavos) },
    }),
  );

/** Scale label `20 IIIII WWWWW C` for a weight in grams. */
export const scaleLabel = (itemCode: string, grams: number): string => {
  const body = `20${itemCode}${String(grams).padStart(5, '0')}`;
  return `${body}${gs1CheckDigit(body)}`;
};

export interface TestServer extends ComposedApp {
  readonly baseUrl: string;
  readonly clock: FixedClock;
  readonly logger: MemoryLogger;
  stop(): Promise<void>;
}

/** The real app (fake adapters) on a random port, with a small seeded catalog. */
export async function startTestServer(env: NodeJS.ProcessEnv = {}): Promise<TestServer> {
  const repos = inMemoryRepositories();
  await repos.catalog.save(product('p-leche', 'Leche entera 1 L', BARCODES.ean13, 2_650));
  await repos.catalog.save(product('p-pan', 'Pan de caja', BARCODES.ean8, 4_200));
  await repos.catalog.save(
    unwrap(
      createProduct({
        id: productId('p-jitomate'),
        storeId: DEMO_STORE.id,
        name: 'Jitomate saladet',
        barcode: null,
        pricing: { kind: 'weighted', pricePerKg: Money.of(3_290), itemCode: '00042' },
      }),
    ),
  );

  const clock = new FixedClock('2026-12-01T12:00:00.000Z');
  const logger = new MemoryLogger();
  const composed = composeApp(loadConfig(env), {
    clock,
    ids: new SequentialIds('t'),
    logger,
    repositories: repos,
    sseHeartbeatMs: 50,
    // The same environment the config was loaded from, so the retirement warning (#336) is
    // observable in the test logger exactly as it is at boot.
    env,
  });
  // Startup work (demo stores, catalog) must be done before the first request.
  await composed.ready;
  return { ...composed, clock, logger, ...(await listen(composed.app)) };
}

/** Serves an already-composed app on a random port. */
export async function listen(app: Express) {
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

/** Small JSON client returning status, headers and parsed body. */
export function client(baseUrl: string) {
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      body: (text ? JSON.parse(text) : null) as unknown,
    };
  };
  return {
    get: (path: string, headers?: Record<string, string>) => call('GET', path, undefined, headers),
    post: (path: string, body?: unknown, headers?: Record<string, string>) =>
      call('POST', path, body ?? {}, headers),
    put: (path: string, body: unknown, headers?: Record<string, string>) => call('PUT', path, body, headers),
    patch: (path: string, body: unknown, headers?: Record<string, string>) =>
      call('PATCH', path, body, headers),
    delete: (path: string, headers?: Record<string, string>) => call('DELETE', path, undefined, headers),
  };
}

/**
 * Opens an SSE stream and collects `data:` payloads until `done` returns true.
 * `onOpen` runs after the first event arrives (e.g. to trigger the payment).
 */
export async function collectEvents(
  url: string,
  done: (event: unknown) => boolean,
  onOpen: () => Promise<unknown>,
  timeoutMs = 4_000,
): Promise<unknown[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const res = await fetch(url, { signal: controller.signal });
  if (!res.body) throw new Error('No stream');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events: unknown[] = [];
  let buffer = '';
  let opened = false;
  try {
    for (;;) {
      const { value, done: ended } = await reader.read();
      if (ended) break;
      buffer += decoder.decode(value, { stream: true });
      let index: number;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const data = chunk
          .split('\n')
          .filter((l) => l.startsWith('data: '))
          .map((l) => l.slice(6))
          .join('');
        if (!data) continue;
        events.push(JSON.parse(data) as unknown);
        if (!opened) {
          opened = true;
          await onOpen();
        }
      }
      if (events.length > 0 && done(events.at(-1))) break;
    }
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => undefined);
  }
  return events;
}

/** The bearer header merchant routes expect. */
export const authorization = (token: string): Record<string, string> => ({
  authorization: `Bearer ${token}`,
});

/** A merchant account created through the real sign-up endpoint, ready for authenticated calls. */
export interface SignedUpMerchant {
  readonly token: string;
  readonly merchantId: string;
  readonly email: string;
  readonly expiresAt: string;
}

/**
 * Signs a merchant up over HTTP. Every call goes through scrypt, so keep the number of sign-ups
 * per test small. `email` defaults to a fresh address so two merchants never collide.
 */
export async function signUpMerchant(
  http: ReturnType<typeof client>,
  overrides: { name?: string; email?: string; password?: string; role?: 'buyer' | 'seller' } = {},
): Promise<SignedUpMerchant> {
  const email = overrides.email ?? `duena-${Math.random().toString(36).slice(2, 10)}@example.com`;
  const response = await http.post('/v1/merchant/accounts', {
    name: overrides.name ?? 'Abarrotes La Esquina',
    email,
    password: overrides.password ?? 'contrasena-segura',
    // Omitted by older clients: the sign-up contract defaults to the store owner (`seller`).
    ...(overrides.role === undefined ? {} : { role: overrides.role }),
  });
  if (response.status !== 200) {
    throw new Error(`merchant sign-up failed (${response.status}): ${JSON.stringify(response.body)}`);
  }
  const session = response.body as {
    token: string;
    expiresAt: string;
    merchant: { id: string };
  };
  return { token: session.token, merchantId: session.merchant.id, email, expiresAt: session.expiresAt };
}
