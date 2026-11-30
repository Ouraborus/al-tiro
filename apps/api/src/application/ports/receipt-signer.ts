import type { ReceiptId, Result, StoreId } from '@al-tiro/domain';

/**
 * What a receipt QR proves: Al Tiro issued it, for this receipt and store, for this short
 * rotation window. Times are Unix seconds.
 */
export interface ReceiptClaims {
  readonly receiptId: ReceiptId;
  readonly storeId: StoreId;
  /** Index of the rotation window the QR belongs to (see ReceiptQrService). */
  readonly window: number;
  /** The QR is stale after this instant, even if the receipt itself is still valid. */
  readonly expiresAt: number;
}

export type ReceiptTokenError = 'malformed' | 'unknown-key' | 'bad-signature';

/**
 * Port: signs and verifies receipt QR tokens.
 * Contract (`apps/api/test/contracts/receipt-signer.contract.ts`):
 * - `verify(sign(claims))` returns the same claims.
 * - Any change to the token, or a token signed with an unknown key, is rejected.
 * - Tokens carry a key id so keys can rotate without invalidating receipts already issued.
 * - Verification checks authenticity only; time checks belong to the caller.
 */
export interface ReceiptSigner {
  sign(claims: ReceiptClaims): string;
  verify(token: string): Result<ReceiptClaims, ReceiptTokenError>;
}
