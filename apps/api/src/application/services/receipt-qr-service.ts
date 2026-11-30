import { err, ok, type Receipt, type Result } from '@al-tiro/domain';
import type { ReceiptClaims, ReceiptSigner } from '../ports/receipt-signer.js';

export interface ReceiptQrOptions {
  /** A new QR is shown every `rotationSeconds`. */
  readonly rotationSeconds: number;
  /** Extra time a QR is accepted after its window ends (slow scans, clock skew). */
  readonly graceSeconds: number;
}

export const DEFAULT_RECEIPT_QR_OPTIONS: ReceiptQrOptions = { rotationSeconds: 15, graceSeconds: 15 };

export interface ReceiptQr {
  readonly token: string;
  /** When the PWA should fetch the next QR. */
  readonly refreshAt: Date;
}

export type ReceiptQrError = 'forged' | 'stale-qr';

/**
 * Issues and reads the rotating QR shown on the digital receipt. Each QR is valid for at most
 * `rotationSeconds + graceSeconds`, so a screenshot shared with someone else goes stale quickly.
 */
export class ReceiptQrService {
  constructor(
    private readonly signer: ReceiptSigner,
    private readonly options: ReceiptQrOptions = DEFAULT_RECEIPT_QR_OPTIONS,
  ) {
    if (options.rotationSeconds < 1 || options.graceSeconds < 0)
      throw new Error('Invalid receipt QR options');
  }

  issue(receipt: Receipt, now: Date): ReceiptQr {
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const window = Math.floor(nowSeconds / this.options.rotationSeconds);
    const windowEnd = (window + 1) * this.options.rotationSeconds;
    const receiptEnd = Math.floor(receipt.expiresAt.getTime() / 1000);
    const claims: ReceiptClaims = {
      receiptId: receipt.id,
      storeId: receipt.storeId,
      window,
      expiresAt: Math.min(windowEnd + this.options.graceSeconds, receiptEnd),
    };
    return { token: this.signer.sign(claims), refreshAt: new Date(windowEnd * 1000) };
  }

  read(token: string, now: Date): Result<ReceiptClaims, ReceiptQrError> {
    const verified = this.signer.verify(token);
    if (!verified.ok) return err('forged');
    if (Math.floor(now.getTime() / 1000) > verified.value.expiresAt) return err('stale-qr');
    return ok(verified.value);
  }
}
