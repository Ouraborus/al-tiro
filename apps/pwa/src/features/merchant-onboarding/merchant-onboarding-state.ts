import type { MerchantStoreDto, StoreProfileDto } from '@al-tiro/contracts';
import { DEFAULT_TIME_ZONE } from '@al-tiro/domain';
import type { AppError } from '../../app/errors';

/** What the form can tell the merchant: a local field, or a classified API failure (ADR-0015). */
export type OnboardingError = 'name';

export interface FormState {
  readonly kind: 'form';
  readonly submitting: boolean;
  readonly error: OnboardingError | null;
  /** An account or transport failure, rendered by the shared error state. */
  readonly failure: AppError | null;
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
  /** Whether the store may use its own pey account; `false` in hackathon demo mode (#31). */
  readonly livePaymentsAllowed: boolean;
}

export const EMPTY_FORM: FormState = { kind: 'form', submitting: false, error: null, failure: null };

/** A store name has to be readable on the entry QR page: 2 to 80 characters. */
export const nameProblem = (name: string): boolean => {
  const trimmed = name.trim();
  return trimmed.length < 2 || trimmed.length > 80;
};

/**
 * A create failure is either the name field (the only field the server validates beyond the
 * contract) or an `AppError` the shared state renders.
 */
export type OnboardingFailure =
  | { readonly kind: 'field'; readonly field: OnboardingError }
  | { readonly kind: 'api'; readonly error: AppError };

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
  /** The list could not be read for another reason (classified by the shared error system). */
  | { readonly kind: 'error'; readonly error: AppError };

/** The payment state a store row badges, folded from the DTO's summary. */
export type StoreStatus =
  'simulated' | 'demo' | 'waiting' | 'processing' | 'active' | 'suspended' | 'attention';

/**
 * Where the store's payment-account step stands. A suspension outranks everything, as in
 * `/alta/pagos`: while the key or the CoDi account is broken no charge is attempted.
 */
export const storeStatus = (store: MerchantStoreDto): StoreStatus => {
  if (store.suspendedAt !== null) return 'suspended';
  if (store.paymentMode === 'live') return 'active';
  // Hackathon demo mode (#31): nothing waits on pey. HACKATHON(#31): remove after Hackatón México 2026
  if (!store.livePaymentsAllowed) return 'demo';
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
  // The device record predates the zone (#153); the offline row is not used for a metrics
  // window, so the historical default is the honest value until the API is reachable again.
  timeZone: DEFAULT_TIME_ZONE,
  connected: record.paymentMode === 'live',
  codiStatus: null,
  suspendedAt: null,
  suspensionReason: null,
  livePaymentsAllowed: record.livePaymentsAllowed,
});
