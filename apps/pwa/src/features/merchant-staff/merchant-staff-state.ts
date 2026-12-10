import { MIN_MERCHANT_PASSWORD_LENGTH } from '@al-tiro/contracts';
import type { MerchantStaffReviewerDto, MerchantStoreDto } from '@al-tiro/contracts';
import type { AppError } from '../../app/errors';

/** What `/alta/equipo` shows while it reads the reviewer list (#338). */
export type StaffState =
  /** The reviewers and the seller's stores are being read. */
  | { readonly kind: 'loading' }
  /** The list arrived; an empty list still renders the empty state with its way to add one. */
  | { readonly kind: 'ready'; readonly reviewers: readonly MerchantStaffReviewerDto[] }
  /** The list could not be read: the shared error state offers the retry. */
  | { readonly kind: 'error'; readonly error: AppError };

/** A reviewer's name: the same 2–80 characters the shared contract accepts. */
export const nameProblem = (value: string): boolean => {
  const name = value.trim();
  return name.length < 2 || name.length > 80;
};

/** A reviewer's email: the same loose check the sign-up form uses. */
export const emailProblem = (value: string): boolean => {
  const email = value.trim();
  return email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

/**
 * The temporary password is held to the shared minimum (`MIN_MERCHANT_PASSWORD_LENGTH`), which is
 * the same constant the sign-up form and the contracts use: the seller can never hand out a
 * weaker credential than a person could choose at `/entrar`.
 */
export const passwordProblem = (value: string): boolean => value.length < MIN_MERCHANT_PASSWORD_LENGTH;

/** The ids the seller assigned to a reviewer, in the seller's store order. */
export const assignedStoreIds = (
  stores: readonly MerchantStoreDto[],
  reviewer: MerchantStaffReviewerDto,
): readonly string[] =>
  stores.filter((store) => reviewer.stores.some((s) => s.id === store.id)).map((s) => s.id);
