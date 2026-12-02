import type { MerchantStoreDto, StoreProfileDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from '../../services/api/shopper-api';

/** What the form can tell the merchant. `name` points at the field; the rest are transport. */
export type OnboardingError = 'name' | 'offline' | 'unavailable';

export interface FormState {
  readonly kind: 'form';
  readonly submitting: boolean;
  readonly error: OnboardingError | null;
}

export interface DoneState {
  readonly kind: 'done';
  readonly store: StoreView;
}

export type OnboardingState = FormState | DoneState;

/** The part of the created store the screen shows. */
export interface StoreView {
  readonly id: string;
  readonly name: string;
  readonly branch: string | null;
  readonly entryCode: string;
  readonly entryPath: string;
  readonly copiedProducts: number;
}

export const EMPTY_FORM: FormState = { kind: 'form', submitting: false, error: null };

/** A store name has to be readable on the entry QR page: 2 to 80 characters. */
export const nameProblem = (name: string): boolean => {
  const trimmed = name.trim();
  return trimmed.length < 2 || trimmed.length > 80;
};

/**
 * `validation-failed` here means the server refused the name (the only field it validates beyond
 * the contract), so it is shown on the field instead of as a generic failure.
 */
export const onboardingError = (code: ApiErrorCode): OnboardingError =>
  code === 'validation-failed' || code === 'invalid-entry-code' || code === 'entry-code-taken'
    ? 'name'
    : code === 'network-unavailable'
      ? 'offline'
      : 'unavailable';

/**
 * The store rows above the create form.
 *
 * The list is read from the API every visit: a returning merchant on a phone that never created
 * the store still sees it. The device record is only what remains when there is no network.
 */
export type StoresState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly stores: readonly MerchantStoreDto[] }
  /** No network: show the remembered store if there is one, with an explicit offline note. */
  | { readonly kind: 'offline'; readonly record: StoreProfileDto | null }
  /** The list could not be read for another reason. */
  | { readonly kind: 'error' };

/** The payment state a store row badges, folded from the DTO's summary. */
export type StoreStatus = 'simulated' | 'waiting' | 'processing' | 'active' | 'suspended' | 'attention';

/**
 * Where the store's payment-account step stands. A suspension outranks everything, as in
 * `/alta/pagos`: while the key or the CoDi account is broken no charge is attempted.
 */
export const storeStatus = (store: MerchantStoreDto): StoreStatus => {
  if (store.suspendedAt !== null) return 'suspended';
  if (store.paymentMode === 'live') return 'active';
  if (store.codiStatus === 'ERROR') return 'attention';
  if (store.codiStatus === 'PROCESSING') return 'processing';
  // Connected but still waiting for pey's CoDi activation: payments are simulated meanwhile.
  if (store.connected) return 'waiting';
  return 'simulated';
};

/**
 * The one row the device can still draw without a network. It carries no API truth beyond what
 * was saved when the store was created, which is exactly why the screen labels it offline.
 */
export const storeFromRecord = (record: StoreProfileDto): MerchantStoreDto => ({
  id: record.id,
  name: record.name,
  branch: record.branch,
  entryCode: record.entryCode,
  paymentMode: record.paymentMode,
  connected: record.paymentMode === 'live',
  codiStatus: null,
  suspendedAt: null,
  suspensionReason: null,
});
