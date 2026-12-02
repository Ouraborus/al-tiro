import type { PaymentAccountDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from '../../services/api/shopper-api';

/** What the connect step can tell the merchant, on the form or while following the activation. */
export type PaymentsError =
  | 'webhook'
  | 'apiKey'
  | 'webhookSecret'
  | 'offline'
  | 'unavailable'
  | 'rejected'
  | 'provider'
  | 'notConnected'
  | 'storeNotFound';

export type PaymentsState =
  /** Reading the store's payment account. */
  | { readonly kind: 'loading' }
  /** Not connected yet: the webhook URL and the one-time credential form. */
  | {
      readonly kind: 'form';
      readonly account: PaymentAccountDto;
      readonly submitting: boolean;
      readonly error: PaymentsError | null;
    }
  /** Credentials stored: follow pey's CoDi activation until the store charges for real. */
  | {
      readonly kind: 'status';
      readonly account: PaymentAccountDto;
      readonly refreshing: boolean;
      readonly error: PaymentsError | null;
      /** One-shot note under the status after a refresh, announced but not persisted. */
      readonly checked: boolean;
      /** The credentials were just stored: say they will not be shown again. */
      readonly saved: boolean;
      /** Asking the merchant to confirm the offboarding before deleting the credentials. */
      readonly confirmingDisconnect: boolean;
      /** The delete request is in flight. */
      readonly disconnecting: boolean;
    }
  /** The payment account could not be read at all. */
  | { readonly kind: 'error'; readonly error: PaymentsError };

/** The four states `PaymentAccountDto` collapses into for the merchant. */
export type AccountPhase = 'suspended' | 'pending' | 'processing' | 'error' | 'live' | 'demo';

/**
 * Where the merchant's CoDi activation stands. A suspension outranks everything: while the key
 * or the CoDi account is broken no charge is attempted. `paymentMode` is the server's decision:
 * only when it is `live` do charges go to the merchant's account. Everything else is simulated.
 */
export const accountPhase = (account: PaymentAccountDto): AccountPhase => {
  // `suspendedAt` is the server's explicit "cannot charge" signal (key rejected, CoDi ERROR).
  if (account.suspendedAt !== null) return 'suspended';
  if (account.paymentMode === 'live') return 'live';
  if (account.codiStatus === 'ERROR') return 'error';
  if (account.codiStatus === 'PROCESSING') return 'processing';
  // Connected but `codiStatus` unknown yet reads as waiting: it is never live without pey.
  return account.connected ? 'pending' : 'demo';
};

/** The form fields the PATCH needs, as the merchant typed them. */
export interface ConnectFields {
  readonly apiKey: string;
  readonly webhookSecret: string;
  readonly apiKeyId: string;
  readonly bankAccountId: string;
}

/** Local checks before spending a request: both secrets are at least 8 characters. */
export const fieldsProblem = (fields: ConnectFields): 'apiKey' | 'webhookSecret' | null => {
  if (fields.apiKey.trim().length < 8) return 'apiKey';
  if (fields.webhookSecret.trim().length < 8) return 'webhookSecret';
  return null;
};

/** Maps a failed read to what the screen shows. */
export const loadError = (code: ApiErrorCode): PaymentsError =>
  code === 'network-unavailable'
    ? 'offline'
    : code === 'store-not-found'
      ? 'storeNotFound'
      : code === 'store-not-connected'
        ? 'notConnected'
        : 'unavailable';

/** Maps a failed connect/refresh to the message (field or whole-form). */
export const connectError = (code: ApiErrorCode): PaymentsError =>
  code === 'network-unavailable'
    ? 'offline'
    : code === 'payment-rejected' || code === 'validation-failed'
      ? 'rejected'
      : code === 'store-not-found'
        ? 'storeNotFound'
        : code === 'payment-provider-unavailable'
          ? 'provider'
          : 'unavailable';
