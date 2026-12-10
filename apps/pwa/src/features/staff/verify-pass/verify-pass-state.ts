import type { VerificationDto } from '@al-tiro/contracts';
import type { AppError } from '../../../app/errors';
import type { ScannerFailure } from '../../../services/scanner/barcode-scanner';

export type VerificationVerdict = VerificationDto['verdict'];
export type VerifiedReceipt = NonNullable<VerificationDto['receipt']>;
/** The exit decision the server computed for a valid receipt. */
export type CheckDecision = NonNullable<VerificationDto['check']>;

/** The reviewer's local clock (the store's time zone on the phone), like the staff panel times. */
const VERIFIED_AT = new Intl.DateTimeFormat('es-MX', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** `2026-12-01T12:01:00.000Z` → `06:01`: when a reused pass was first scanned. */
export const formatVerifiedAt = (iso: string): string => VERIFIED_AT.format(new Date(iso));

export type VerifyState =
  | { readonly kind: 'scanning' }
  | { readonly kind: 'camera-error'; readonly error: ScannerFailure }
  | { readonly kind: 'verifying' }
  /** The server could not answer: classified by the shared error system (ADR-0015). */
  | { readonly kind: 'failure'; readonly error: AppError }
  | { readonly kind: 'unauthorized' }
  /** The account has no store assigned: there is nothing it could verify (#339). */
  | { readonly kind: 'no-stores' }
  | {
      readonly kind: 'result';
      readonly verdict: VerificationVerdict;
      readonly receipt: VerifiedReceipt | null;
      /** The check the server asked for, or `null` (never valid, or cleared). */
      readonly decision: CheckDecision | null;
    };

/**
 * Maps the server's answer to the screen. The decision is not taken here: the server already
 * weighed the basket and the store's risk policy, so a tampered client cannot skip a check.
 */
export function resultState(verification: VerificationDto): VerifyState {
  const { verdict, receipt, check } = verification;
  const decision = verdict === 'valid' && receipt !== null ? check : null;
  return { kind: 'result', verdict, receipt, decision };
}
