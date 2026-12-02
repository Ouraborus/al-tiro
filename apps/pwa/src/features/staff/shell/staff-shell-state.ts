import type { ApiErrorCode } from '../../../services/api/shopper-api';

/** What the sign-in screen can tell staff. Never which half of the credential was wrong. */
export type StaffError = 'invalid' | 'offline' | 'unavailable';

export interface SignedOutState {
  readonly kind: 'signed-out';
  readonly submitting: boolean;
  readonly error: StaffError | null;
}

export interface SignedInState {
  readonly kind: 'signed-in';
  readonly storeName: string;
}

export type StaffShellState = SignedOutState | SignedInState;

export const SIGNED_OUT: SignedOutState = { kind: 'signed-out', submitting: false, error: null };

/** Maps an API failure to what the counter needs to know. */
export const signInFailure = (code: ApiErrorCode): StaffError =>
  code === 'invalid-credentials' ? 'invalid' : code === 'network-unavailable' ? 'offline' : 'unavailable';
