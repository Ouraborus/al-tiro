import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { err, ok, type Result } from '@al-tiro/domain';
import type {
  ReceiptClaims,
  ReceiptSigner,
  ReceiptTokenError,
} from '../../application/ports/receipt-signer.js';
import { appendSignature, decodeToken, encodePayload } from './receipt-token-format.js';

export interface Ed25519KeyConfig {
  /** Key id embedded in every token. */
  readonly keyId: string;
  /** PKCS#8 PEM. Only the active key needs it. */
  readonly privateKeyPem?: string;
  /** SPKI PEM. */
  readonly publicKeyPem: string;
}

/**
 * Asymmetric signer: only the API holds the private key; the public keys could be shared with
 * other verifiers (e.g. a future offline staff device) without letting them forge receipts.
 * Several public keys can be configured at once so keys rotate without breaking live receipts.
 */
export class Ed25519ReceiptSigner implements ReceiptSigner {
  private readonly privateKey: KeyObject;
  private readonly publicKeys: ReadonlyMap<string, KeyObject>;

  constructor(
    keys: readonly Ed25519KeyConfig[],
    private readonly activeKeyId: string,
  ) {
    const active = keys.find((k) => k.keyId === activeKeyId);
    if (!active?.privateKeyPem) throw new Error(`Active receipt key "${activeKeyId}" has no private key`);
    this.privateKey = createPrivateKey(active.privateKeyPem);
    if (this.privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Receipt keys must be Ed25519');
    this.publicKeys = new Map(keys.map((k) => [k.keyId, createPublicKey(k.publicKeyPem)]));
  }

  sign(claims: ReceiptClaims): string {
    const signedPart = encodePayload(this.activeKeyId, claims);
    return appendSignature(signedPart, sign(null, Buffer.from(signedPart), this.privateKey));
  }

  verify(token: string): Result<ReceiptClaims, ReceiptTokenError> {
    const decoded = decodeToken(token);
    if (!decoded) return err('malformed');
    const publicKey = this.publicKeys.get(decoded.keyId);
    if (!publicKey) return err('unknown-key');
    const valid = verify(null, Buffer.from(decoded.signedPart), publicKey, decoded.signature);
    return valid ? ok(decoded.claims) : err('bad-signature');
  }
}
