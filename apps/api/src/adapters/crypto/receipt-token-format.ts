import { receiptId, storeId, type ReceiptId, type StoreId } from '@al-tiro/domain';
import type { ReceiptClaims } from '../../application/ports/receipt-signer.js';

/**
 * Compact token: `AT1.<base64url(payload)>.<base64url(signature)>`.
 * Payload: `{ "k": keyId, "r": receiptId, "s": storeId, "w": window, "e": expiresAt }`.
 * Short keys keep the QR small enough to scan quickly on low-end phones.
 */
export const TOKEN_PREFIX = 'AT1';

export interface DecodedToken {
  readonly keyId: string;
  readonly claims: ReceiptClaims;
  /** Exactly the bytes that were signed. */
  readonly signedPart: string;
  readonly signature: Buffer;
}

export function encodePayload(keyId: string, claims: ReceiptClaims): string {
  const payload = { k: keyId, r: claims.receiptId, s: claims.storeId, w: claims.window, e: claims.expiresAt };
  return `${TOKEN_PREFIX}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
}

export function appendSignature(signedPart: string, signature: Buffer): string {
  return `${signedPart}.${signature.toString('base64url')}`;
}

export function decodeToken(token: string): DecodedToken | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;
  const [prefix, payloadPart, signaturePart] = parts as [string, string, string];
  if (!/^[A-Za-z0-9_-]+$/.test(payloadPart) || !/^[A-Za-z0-9_-]+$/.test(signaturePart)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null) return null;
  const { k, r, s, w, e } = payload as Record<string, unknown>;
  if (typeof k !== 'string' || typeof r !== 'string' || typeof s !== 'string') return null;
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(e)) return null;

  let ids: { receipt: ReceiptId; store: StoreId };
  try {
    ids = { receipt: receiptId(r), store: storeId(s) };
  } catch {
    return null;
  }
  return {
    keyId: k,
    claims: { receiptId: ids.receipt, storeId: ids.store, window: w as number, expiresAt: e as number },
    signedPart: `${prefix}.${payloadPart}`,
    signature: Buffer.from(signaturePart, 'base64url'),
  };
}
