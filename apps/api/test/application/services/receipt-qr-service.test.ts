import { Receipt, receiptId } from '@al-tiro/domain';
import { aPaidCheckout } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { HmacReceiptSigner } from '../../../src/adapters/crypto/hmac-receipt-signer.js';
import { ReceiptQrService } from '../../../src/application/services/receipt-qr-service.js';

const signer = new HmacReceiptSigner(new Map([['k1', 'secret']]), 'k1');
const issuedAt = new Date('2026-12-01T12:02:00.000Z'); // Unix 1796126520, a multiple of 15
const at = (seconds: number) => new Date(issuedAt.getTime() + seconds * 1000);

const receipt = (() => {
  const r = Receipt.issue({ id: receiptId('r-1'), checkout: aPaidCheckout(), now: issuedAt });
  if (!r.ok) throw new Error(r.error);
  return r.value.receipt;
})();

describe('ReceiptQrService', () => {
  const qr = new ReceiptQrService(signer, { rotationSeconds: 15, graceSeconds: 15 });

  it('issues a QR for the current window and says when to refresh', () => {
    const issued = qr.issue(receipt, at(4));
    expect(issued.refreshAt).toEqual(at(15));
    const claims = qr.read(issued.token, at(4));
    expect(claims.ok && claims.value).toMatchObject({ receiptId: 'r-1', storeId: 'store-demo' });
  });

  it('rotates: QRs from different windows differ', () => {
    expect(qr.issue(receipt, at(1)).token).not.toBe(qr.issue(receipt, at(16)).token);
  });

  it('accepts a QR until the end of its window plus grace, then reports it stale', () => {
    const { token } = qr.issue(receipt, at(1));
    expect(qr.read(token, at(30)).ok).toBe(true);
    expect(qr.read(token, at(31))).toEqual({ ok: false, error: 'stale-qr' });
  });

  it('judges a QR by its own window, not by the receipt expiry (#299)', () => {
    // Two seconds before the receipt ends; the token is still fresh three seconds later, so
    // `read` accepts it. The receipt's own `Receipt.verify` answers `expired`; a fresh QR must
    // never be mistaken for a screenshot.
    const lastSeconds = (receipt.expiresAt.getTime() - issuedAt.getTime()) / 1000 - 2;
    const { token } = qr.issue(receipt, at(lastSeconds));
    expect(qr.read(token, at(lastSeconds + 3)).ok).toBe(true);
  });

  it('keeps issuing fresh tokens past the receipt expiry (#299)', () => {
    const afterExpiry = at(31 * 60);
    const { token } = qr.issue(receipt, afterExpiry);
    expect(qr.read(token, afterExpiry).ok).toBe(true);
  });

  it('reports any signature problem as forged', () => {
    const outsider = new HmacReceiptSigner(new Map([['k1', 'other']]), 'k1');
    const { token } = new ReceiptQrService(outsider).issue(receipt, at(1));
    expect(qr.read(token, at(1))).toEqual({ ok: false, error: 'forged' });
    expect(qr.read('garbage', at(1))).toEqual({ ok: false, error: 'forged' });
  });

  it('rejects invalid options', () => {
    expect(() => new ReceiptQrService(signer, { rotationSeconds: 0, graceSeconds: 0 })).toThrow();
  });
});
