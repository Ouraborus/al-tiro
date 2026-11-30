import { createHmac, timingSafeEqual } from 'node:crypto';
import { err, ok, type Result } from '@al-tiro/domain';
import type {
  ReceiptClaims,
  ReceiptSigner,
  ReceiptTokenError,
} from '../../application/ports/receipt-signer.js';
import { appendSignature, decodeToken, encodePayload } from './receipt-token-format.js';

/**
 * Symmetric signer for local development and tests (no key pair to manage).
 * Same token format and contract as `Ed25519ReceiptSigner`; production uses Ed25519.
 */
export class HmacReceiptSigner implements ReceiptSigner {
  constructor(
    private readonly secrets: ReadonlyMap<string, string>,
    private readonly activeKeyId: string,
  ) {
    if (!secrets.has(activeKeyId)) throw new Error(`Unknown active receipt key "${activeKeyId}"`);
  }

  sign(claims: ReceiptClaims): string {
    const signedPart = encodePayload(this.activeKeyId, claims);
    return appendSignature(signedPart, this.mac(this.activeKeyId, signedPart));
  }

  verify(token: string): Result<ReceiptClaims, ReceiptTokenError> {
    const decoded = decodeToken(token);
    if (!decoded) return err('malformed');
    if (!this.secrets.has(decoded.keyId)) return err('unknown-key');
    const expected = this.mac(decoded.keyId, decoded.signedPart);
    const valid =
      expected.length === decoded.signature.length && timingSafeEqual(expected, decoded.signature);
    return valid ? ok(decoded.claims) : err('bad-signature');
  }

  private mac(keyId: string, data: string): Buffer {
    return createHmac('sha256', this.secrets.get(keyId) as string)
      .update(data)
      .digest();
  }
}
