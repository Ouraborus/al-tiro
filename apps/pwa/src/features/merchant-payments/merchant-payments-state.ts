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

/**
 * Which credentials the form collects: the first pair of a store that is not connected yet, or a
 * replacement pair for an account that already charges (`rotate`, issue #109).
 */
export type FormMode = 'connect' | 'rotate';

export type PaymentsState =
  /** Reading the store's payment account. */
  | { readonly kind: 'loading' }
  /**
   * The credential form. `mode` decides the endpoint and the copy: `connect` stores the first
   * key, `rotate` replaces it and keeps the retired webhook secret alive for the overlap window.
   */
  | {
      readonly kind: 'form';
      readonly account: PaymentAccountDto;
      readonly mode: FormMode;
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
      /** The keys were just rotated: say when the retired webhook secret stops. */
      readonly rotated: boolean;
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

/** The form fields the PATCH/rotate requests need, as the merchant typed them. */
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

/**
 * The retired webhook secret stops verifying deliveries at this instant (the end of the 24 h
 * overlap). The merchant lives in Mexico City, so the deadline is always shown in that zone,
 * whatever the device clock is set to.
 */
const overlapDeadline = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Mexico_City',
});

/** `2026-12-03T23:00:00.000Z` → `4 de diciembre de 2026 a las 5:00 p.m.` (Mexico City). */
export const formatOverlapDeadline = (iso: string): string => overlapDeadline.format(new Date(iso));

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

/** Maps a failed rotation to the message; a store that lost its account says so. */
export const rotateError = (code: ApiErrorCode): PaymentsError =>
  code === 'store-not-connected' ? 'notConnected' : connectError(code);
