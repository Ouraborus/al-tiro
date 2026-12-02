import type { VerificationDto } from '@al-tiro/contracts';
import { Money, type AuditDecision, type AuditPolicy } from '@al-tiro/domain';
import type { ScannerFailure } from '../../../services/scanner/barcode-scanner';

export type VerificationVerdict = VerificationDto['verdict'];
export type VerifiedReceipt = NonNullable<VerificationDto['receipt']>;

export type VerifyState =
  | { readonly kind: 'scanning' }
  | { readonly kind: 'camera-error'; readonly error: ScannerFailure }
  | { readonly kind: 'verifying' }
  | { readonly kind: 'network' }
  | { readonly kind: 'unauthorized' }
  | {
      readonly kind: 'result';
      readonly verdict: VerificationVerdict;
      readonly receipt: VerifiedReceipt | null;
      /** `null` unless the verdict is `valid`: only a genuine pass can be cleared. */
      readonly decision: AuditDecision | null;
    };

/**
 * Turns the server's verdict into what staff see. Only a `valid` verdict asks the audit policy: a
 * forged, used or expired pass has an outcome of its own and never "passes with a quick check".
 */
export function resultState(verification: VerificationDto, policy: AuditPolicy): VerifyState {
  const { verdict, receipt } = verification;
  if (verdict !== 'valid' || receipt === null) {
    return { kind: 'result', verdict, receipt, decision: null };
  }
  return {
    kind: 'result',
    verdict,
    receipt,
    decision: policy.decide({
      basketLines: receipt.lines.length,
      total: Money.of(receipt.totalCentavos),
    }),
  };
}
