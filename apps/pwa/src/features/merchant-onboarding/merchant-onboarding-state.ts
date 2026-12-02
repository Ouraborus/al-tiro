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
