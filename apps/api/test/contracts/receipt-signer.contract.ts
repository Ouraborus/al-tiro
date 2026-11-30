import { receiptId, storeId } from '@al-tiro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ReceiptClaims, ReceiptSigner } from '../../src/application/ports/receipt-signer.js';

export const sampleClaims: ReceiptClaims = {
  receiptId: receiptId('r-123'),
  storeId: storeId('store-demo'),
  window: 119_000_000,
  expiresAt: 1_785_000_030,
};

/** Flips one character of the payload segment (keeps base64url alphabet). */
const tamperPayload = (token: string): string => {
  const [prefix, payload, signature] = token.split('.') as [string, string, string];
  const i = Math.floor(payload.length / 2);
  const flipped = payload[i] === 'A' ? 'B' : 'A';
  return `${prefix}.${payload.slice(0, i)}${flipped}${payload.slice(i + 1)}.${signature}`;
};

/**
 * ReceiptSigner contract. `other` must be a signer of the same kind with different keys:
 * tokens from one must be rejected by the other.
 */
export function describeReceiptSignerContract(
  name: string,
  setup: () => { signer: ReceiptSigner; other: ReceiptSigner },
): void {
  describe(`ReceiptSigner contract: ${name}`, () => {
    let signer: ReceiptSigner;
    let other: ReceiptSigner;

    beforeEach(() => {
      ({ signer, other } = setup());
    });

    it('round-trips claims', () => {
      expect(signer.verify(signer.sign(sampleClaims))).toEqual({ ok: true, value: sampleClaims });
    });

    it('produces compact, URL-safe tokens suitable for a QR code', () => {
      const token = signer.sign(sampleClaims);
      expect(token).toMatch(/^AT1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      expect(token.length).toBeLessThan(220);
    });

    it('rejects a tampered payload', () => {
      const result = signer.verify(tamperPayload(signer.sign(sampleClaims)));
      expect(result.ok).toBe(false);
      expect(['bad-signature', 'malformed']).toContain(!result.ok && result.error);
    });

    it('rejects a token signed with different keys', () => {
      const result = signer.verify(other.sign(sampleClaims));
      expect(result.ok).toBe(false);
      expect(['bad-signature', 'unknown-key']).toContain(!result.ok && result.error);
    });

    it('rejects a signature moved onto other claims', () => {
      const genuine = signer.sign(sampleClaims).split('.');
      const forgedClaims = signer.sign({ ...sampleClaims, receiptId: receiptId('r-999') }).split('.');
      const spliced = `${forgedClaims[0]}.${forgedClaims[1]}.${genuine[2]}`;
      expect(signer.verify(spliced)).toEqual({ ok: false, error: 'bad-signature' });
    });

    it.each([
      '',
      'AT1.only-two',
      'AT2.e30.c2ln',
      'AT1.!!!.c2ln',
      `AT1.${Buffer.from('not json').toString('base64url')}.c2ln`,
      `AT1.${Buffer.from('{"k":"x","r":"bad id","s":"s","w":1,"e":2}').toString('base64url')}.c2ln`,
      `AT1.${Buffer.from('{"k":"x","r":"r","s":"s","w":"1","e":2}').toString('base64url')}.c2ln`,
    ])('rejects malformed token %#', (token) => {
      expect(signer.verify(token)).toEqual({ ok: false, error: 'malformed' });
    });
  });
}
