import type { ReceiptDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from '../../services/api/shopper-api';

/**
 * What the receipt screen shows.
 * - `ready`: the paid receipt and its live, rotating QR for staff.
 * - `not-ready`: the payment is not confirmed yet (the receipt never appears before that).
 * - `expired`: the receipt is past its exit window; staff can still help.
 */
export type ExitPassState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly receipt: ReceiptDto }
  | { readonly kind: 'not-ready' }
  | { readonly kind: 'expired'; readonly receipt: ReceiptDto }
  | { readonly kind: 'error' }
  | { readonly kind: 'no-session' };

export function stateForReceipt(receipt: ReceiptDto, now: Date): ExitPassState {
  return Date.parse(receipt.expiresAt) <= now.getTime()
    ? { kind: 'expired', receipt }
    : { kind: 'ready', receipt };
}

export function stateForError(code: ApiErrorCode): ExitPassState {
  if (code === 'receipt-not-ready' || code === 'checkout-not-found') return { kind: 'not-ready' };
  if (code === 'session-not-found' || code === 'session-expired') return { kind: 'no-session' };
  return { kind: 'error' };
}

/** When to fetch the next QR: at its refresh time, never sooner than 1 s, never later than 15 s. */
export function nextQrDelay(refreshAt: string, now: number): number {
  return Math.min(15_000, Math.max(1_000, Date.parse(refreshAt) - now + 150));
}

const clock = new Intl.DateTimeFormat('es-MX', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
const time = new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit' });

/** `19:42:05`: the live clock next to the QR. */
export const formatClock = (date: Date): string => clock.format(date);

/** `7:42 p.m.`: times people read on the receipt. */
export const formatTime = (iso: string): string => time.format(new Date(iso));
