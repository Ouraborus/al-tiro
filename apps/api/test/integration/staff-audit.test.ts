import {
  CheckoutDto,
  RecentDifferencesDto,
  ReceiptQrDto,
  SessionDto,
  StaffReceiptDto,
  VerificationDto,
} from '@al-tiro/contracts';
import { checkoutId, merchantId, paymentRequestId } from '@al-tiro/domain';
import { BARCODES } from '@al-tiro/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { client, startTestServer, type TestServer } from './support.js';
import type { InMemoryAuditCheckRepository } from '../../src/adapters/persistence/in-memory/in-memory-audit-check-repository.js';
import { reviewerHeaders, signUpReviewer, type ReviewerAccount } from './reviewer.js';

describe('staff audit checks over HTTP', () => {
  let server: TestServer;
  let api: ReturnType<typeof client>;
  /** The reviewer signs in through the one login; its account session is the only credential. */
  let reviewer: ReviewerAccount;
  let STAFF: Record<string, string>;

  beforeEach(async () => {
    // Amounts here are the real prices; the demo discount has its own suite (#330).
    server = await startTestServer({ DEMO_DISCOUNT: 'false' });
    api = client(server.baseUrl);
    reviewer = await signUpReviewer(server);
    STAFF = reviewerHeaders(reviewer);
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
      (await api.post('/v1/staff/receipts/verify', { qrToken: qr.token, scanId: 'scan-audit' }, STAFF)).body,
    );
    if (!verification.receipt) throw new Error('verification returned no receipt');
    return verification.receipt.receiptId;
  };

  it('records a check and returns the store window', async () => {
    const receiptId = await aVerifiedReceipt();

    const first = await api.post('/v1/staff/checks', { receiptId, outcome: 'matched' }, STAFF);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ checks: 1, mismatches: 0 });

    // The same receipt found with a difference later: one row, escalated to mismatch (#307).
    const second = await api.post('/v1/staff/checks', { receiptId, outcome: 'mismatch' }, STAFF);
    expect(second.body).toEqual({ checks: 1, mismatches: 1 });

    expect((await api.get('/v1/staff/checks', STAFF)).body).toEqual({ checks: 1, mismatches: 1 });

    // The account session is the identity: the row keeps the reviewer account, never a token.
    const stored = (server.repositories.auditChecks as InMemoryAuditCheckRepository).all();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.reviewerAccountId).toBe(merchantId(reviewer.merchantId));
    expect(stored[0]?.staffTokenId ?? null).toBeNull();
  });

  it('records one check per receipt however many times the exit is tapped (#307)', async () => {
    const receiptId = await aVerifiedReceipt();

    // A double tap, a retry or a reused pass: every tap answers 200 with the same window.
    for (let tap = 0; tap < 5; tap += 1) {
      expect((await api.post('/v1/staff/checks', { receiptId, outcome: 'matched' }, STAFF)).body).toEqual({
        checks: 1,
        mismatches: 0,
      });
    }
    const escalated = await api.post('/v1/staff/checks', { receiptId, outcome: 'mismatch' }, STAFF);
    expect(escalated.body).toEqual({ checks: 1, mismatches: 1 });
    // A difference is never erased by a later matched tap.
    expect((await api.post('/v1/staff/checks', { receiptId, outcome: 'matched' }, STAFF)).body).toEqual({
      checks: 1,
      mismatches: 1,
    });
    expect((server.repositories.auditChecks as InMemoryAuditCheckRepository).all()).toHaveLength(1);
  });

  it('refuses a receipt that is not the staff store’s own', async () => {
    const res = await api.post(
      '/v1/staff/checks',
      { receiptId: 'r-from-another-store', outcome: 'matched' },
      STAFF,
    );

    expect(res.status).toBe(404);
  });

  it('lists the last differences with their amount and time, newest first (#85)', async () => {
    // A difference is one row per receipt (#307), so the evidence list uses three receipts.
    const matchedReceipt = await aVerifiedReceipt();
    const olderMismatch = await aVerifiedReceipt();
    const newerMismatch = await aVerifiedReceipt();
    await api.post('/v1/staff/checks', { receiptId: matchedReceipt, outcome: 'matched' }, STAFF);
    server.clock.advance(60_000);
    await api.post('/v1/staff/checks', { receiptId: olderMismatch, outcome: 'mismatch' }, STAFF);
    server.clock.advance(60_000);
    await api.post('/v1/staff/checks', { receiptId: newerMismatch, outcome: 'mismatch' }, STAFF);

    const response = await api.get('/v1/staff/checks/recent', STAFF);
    expect(response.status).toBe(200);
    const body = RecentDifferencesDto.parse(response.body);
    expect(body.storeId).toBe('store-demo');
    expect(body.differences.map((difference) => difference.outcome)).toEqual(['mismatch', 'mismatch']);
    expect(body.differences.map((difference) => difference.totalCentavos)).toEqual([2_650, 2_650]);
    expect(body.differences.map((difference) => difference.receiptId)).toEqual([
      newerMismatch,
      olderMismatch,
    ]);
    // Newest first: the instant each mismatch was recorded.
    expect(body.differences[0]?.checkedAt).toBe('2026-12-01T12:02:00.000Z');
    expect(body.differences[1]?.checkedAt).toBe('2026-12-01T12:01:00.000Z');
    // Evidence without identity: no phone, session, or other shopper data on the wire.
    expect(JSON.stringify(response.body)).not.toContain('5512345678');

    // The bound keeps one request from reading an unbounded slice of the store's evidence.
    const limited = RecentDifferencesDto.parse(
      (await api.get('/v1/staff/checks/recent?limit=1', STAFF)).body,
    );
    expect(limited.differences).toEqual([body.differences[0]]);
  });

  it('validates the recent list query and requires the staff credential (#85)', async () => {
    expect((await api.get('/v1/staff/checks/recent')).status).toBe(401);
    for (const query of ['limit=0', 'limit=51', 'limit=abc']) {
      expect((await api.get(`/v1/staff/checks/recent?${query}`, STAFF)).status).toBe(400);
    }
  });

  it('opens the receipt behind a difference, for the staff store only (#85)', async () => {
    const receiptId = await aVerifiedReceipt();

    const response = await api.get(`/v1/staff/receipts/${receiptId}`, STAFF);
    expect(response.status).toBe(200);
    const receipt = StaffReceiptDto.parse(response.body);
    expect(receipt.receiptId).toBe(receiptId);
    expect(receipt.totalCentavos).toBe(2_650);
    expect(receipt.lines.map((line) => line.name)).toEqual(['Leche entera 1 L']);
    expect(JSON.stringify(response.body)).not.toContain('5512345678');

    // Unknown and another store's receipt answer the same 404: no existence leak.
    expect((await api.get('/v1/staff/receipts/r-missing', STAFF)).status).toBe(404);
    // Another reviewer's store is a different store, provisioned through another account.
    const otherReviewer = await signUpReviewer(server, 'store-katia');
    expect((await api.get(`/v1/staff/receipts/${receiptId}`, reviewerHeaders(otherReviewer))).status).toBe(
      404,
    );
  });

  it('requires the staff credential and a valid body', async () => {
    expect((await api.get('/v1/staff/checks')).status).toBe(401);

    const badBody = await api.post('/v1/staff/checks', { receiptId: 'r-1', outcome: 'nope' }, STAFF);
    expect(badBody.status).toBe(400);
  });
});
