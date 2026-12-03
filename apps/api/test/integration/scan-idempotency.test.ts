import { CartDto, ErrorDto } from '@al-tiro/contracts';
import { BARCODES } from '@al-tiro/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { client, startTestServer, type TestServer } from './support.js';

const SCAN_MILK = '2f4b54c8-7d0a-4f0e-9a1b-1c2d3e4f5a6b';
const SCAN_MILK_AGAIN = '9e8d7c6b-5a49-4382-9170-6f5e4d3c2b1a';
const SCAN_BREAD = '7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d';

const errorCode = (body: unknown) => ErrorDto.parse(body).error.code;

describe('scan retries over HTTP (#183)', () => {
  let server: TestServer;
  let api: ReturnType<typeof client>;

  beforeEach(async () => {
    server = await startTestServer();
    api = client(server.baseUrl);
  });

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  /** Enters the demo store and returns the session base path. */
  const enter = async () => {
    const res = await api.post('/v1/sessions', { storeCode: 'demo' });
    expect(res.status).toBe(201);
    return `/v1/sessions/${(res.body as { sessionId: string }).sessionId}`;
  };

  const scan = (base: string, barcode: string, scanId?: string) =>
    api.post(`${base}/cart/items`, scanId === undefined ? { barcode } : { barcode, scanId });

  it('applies a retried scan once, even when the first response was lost', async () => {
    const base = await enter();

    const first = await scan(base, BARCODES.ean13, SCAN_MILK);
    expect(first.status).toBe(200);
    expect(CartDto.parse(first.body).itemCount).toBe(1);

    // The client never saw that response and retries with the same scanId.
    const retry = await scan(base, BARCODES.ean13, SCAN_MILK);
    expect(retry.status).toBe(200);
    expect(CartDto.parse(retry.body).itemCount).toBe(1);
    expect(CartDto.parse((await api.get(`${base}/cart`)).body).itemCount).toBe(1);
  });

  it('adds two units for two different scans of the same barcode', async () => {
    const base = await enter();
    await scan(base, BARCODES.ean13, SCAN_MILK);
    const second = await scan(base, BARCODES.ean13, SCAN_MILK_AGAIN);
    expect(CartDto.parse(second.body).itemCount).toBe(2);
  });

  it('returns the current cart for an old scanId after the cart changed', async () => {
    const base = await enter();
    await scan(base, BARCODES.ean13, SCAN_MILK);
    await scan(base, BARCODES.ean8, SCAN_BREAD);

    // The retry is not applied again; it answers with the cart as it is now.
    const retry = await scan(base, BARCODES.ean13, SCAN_MILK);
    expect(CartDto.parse(retry.body).itemCount).toBe(2);
  });

  it('rejects a malformed scan id and still accepts requests without one (rollout)', async () => {
    const base = await enter();

    const invalid = await scan(base, BARCODES.ean13, 'not-a-uuid');
    expect([invalid.status, errorCode(invalid.body)]).toEqual([400, 'validation-failed']);

    // Clients from before #183 send no id and keep working; two of their scans add two units.
    await scan(base, BARCODES.ean13);
    const second = await scan(base, BARCODES.ean13);
    expect(CartDto.parse(second.body).itemCount).toBe(2);
  });
});
