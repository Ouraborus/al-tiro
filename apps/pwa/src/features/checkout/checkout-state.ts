import type { CartDto, CheckoutDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from '../../services/api/shopper-api';

/**
 * What the payment screen shows.
 * - `review`: the total and where the CoDi request goes (the shopper's mobile number).
 * - `waiting`: the request is in the shopper's bank; guidance and a live wait.
 * - `paid`: the bank confirmed (webhook) and the receipt exists. Only now the receipt opens.
 * - `expired` / `failed`: nothing was charged; send it again.
 */
export type CheckoutState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'review'; readonly cart: CartDto }
  | { readonly kind: 'waiting'; readonly checkout: CheckoutDto }
  | { readonly kind: 'paid'; readonly checkout: CheckoutDto }
  | { readonly kind: 'expired' | 'failed'; readonly checkout: CheckoutDto }
  | { readonly kind: 'empty' }
  | { readonly kind: 'expired-visit' };

export type PayProblem =
  'invalid-phone' | 'offline' | 'provider' | 'store-not-connected' | 'rejected' | 'unavailable';

/** The screen state for a checkout the server reported. */
export function stateFor(checkout: CheckoutDto): CheckoutState {
  switch (checkout.status) {
    case 'paid':
      // Paid but the receipt is still being issued: keep waiting, never show a receipt early.
      return checkout.receiptId ? { kind: 'paid', checkout } : { kind: 'waiting', checkout };
    case 'expired':
      return { kind: 'expired', checkout };
    case 'failed':
      return { kind: 'failed', checkout };
    default:
      return { kind: 'waiting', checkout };
  }
}

export function payProblemFor(code: ApiErrorCode): PayProblem | 'expired-visit' | 'empty' | 'in-progress' {
  switch (code) {
    case 'network-unavailable':
      return 'offline';
    case 'payment-provider-unavailable':
      return 'provider';
    case 'store-not-connected':
      return 'store-not-connected';
    case 'payment-rejected':
    case 'validation-failed':
      return 'rejected';
    case 'session-expired':
    case 'session-not-found':
      return 'expired-visit';
    case 'empty-cart':
      return 'empty';
    case 'checkout-in-progress':
    case 'cart-locked':
      return 'in-progress';
    default:
      return 'unavailable';
  }
}

export const isValidPhone = (value: string): boolean => /^\d{10}$/.test(value);

/** `4 min 05 s` style countdown, as `4:05`. Never negative. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
