import type { CartDto, CheckoutDto } from '@al-tiro/contracts';
import { apiError } from '../../app/errors';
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

/**
 * Whether an API failure means the visit can no longer be used. The classification lives in the
 * shared error system (`app/errors`), not in a screen-specific switch.
 */
export const isEndedVisit = (code: ApiErrorCode): boolean => apiError(code).kind === 'expired-visit';

export const isValidPhone = (value: string): boolean => /^\d{10}$/.test(value);

/** `4 min 05 s` style countdown, as `4:05`. Never negative. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
