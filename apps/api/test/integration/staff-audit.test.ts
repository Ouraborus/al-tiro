import { CheckoutDto, ReceiptQrDto, SessionDto, VerificationDto } from '@al-tiro/contracts';
import { checkoutId, paymentRequestId } from '@al-tiro/domain';
import { BARCODES } from '@al-tiro/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { client, STAFF_TOKEN, startTestServer, type TestServer } from './support.js';

const STAFF = { authorization: `Bearer ${STAFF_TOKEN}` };

describe('staff audit checks over HTTP', () => {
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

  /** Ends a paid visit and returns the receipt id the staff screen would show. */
  const aVerifiedReceipt = async (): Promise<string> => {
    const session = SessionDto.parse((await api.post('/v1/sessions', { storeCode: 'demo' })).body);
    const base = `/v1/sessions/${session.sessionId}`;
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    const checkout = CheckoutDto.parse(
      (await api.post(`${base}/checkout`, { channel: { kind: 'push', phone: '5512345678' } })).body,
    );
    const stored = await server.repositories.checkouts.findById(checkoutId(checkout.id));
    const requestId = stored?.paymentRequest?.id ?? paymentRequestId('missing');
    await api.post(`/v1/dev/payments/${requestId}/settle`, { outcome: 'paid' });

    const qr = ReceiptQrDto.parse((await api.get(`${base}/receipt/qr`)).body);
    const verification = VerificationDto.parse(
      (await api.post('/v1/staff/receipts/verify', { qrToken: qr.token }, STAFF)).body,
    );
    if (!verification.receipt) throw new Error('verification returned no receipt');
    return verification.receipt.receiptId;
  };

  it('records a check and returns the store window', async () => {
    const receiptId = await aVerifiedReceipt();

    const first = await api.post('/v1/staff/checks', { receiptId, outcome: 'matched' }, STAFF);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ checks: 1, mismatches: 0 });

    const second = await api.post('/v1/staff/checks', { receiptId, outcome: 'mismatch' }, STAFF);
    expect(second.body).toEqual({ checks: 2, mismatches: 1 });

    expect((await api.get('/v1/staff/checks', STAFF)).body).toEqual({ checks: 2, mismatches: 1 });
  });

  it('refuses a receipt that is not the staff store’s own', async () => {
    const res = await api.post(
      '/v1/staff/checks',
      { receiptId: 'r-from-another-store', outcome: 'matched' },
      STAFF,
    );

    expect(res.status).toBe(404);
  });

  it('requires the staff credential and a valid body', async () => {
    expect((await api.get('/v1/staff/checks')).status).toBe(401);

    const badBody = await api.post('/v1/staff/checks', { receiptId: 'r-1', outcome: 'nope' }, STAFF);
    expect(badBody.status).toBe(400);
  });
});
