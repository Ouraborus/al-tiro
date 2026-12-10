import type { CreateReviewerRequest, MerchantStaffReviewerDto, MerchantStoreDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import { clearMerchantState } from '../../services/merchant-state';
import { isSessionInvalid } from '../../services/merchant-session';
import type { ApiResult } from '../../services/api/shopper-api';

export type StaffResult<T> =
  | { readonly ok: true; readonly value: T }
  /** The API rejected the session: the caller sends the seller to the one login. */
  | { readonly ok: false; readonly error: 'session' }
  /** A real failure with the shared error system's classification. */
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

/**
 * Reads and mutates the seller's review staff (#338).
 *
 * The screen never touches `fetch`: this service owns the four API calls, clears the account
 * state when the session is gone (ADR-0011) and classifies every failure through the shared
 * error system (ADR-0015). A rejected `email-in-use` is an expected failure the create sheet
 * shows in its field, so it arrives as the failure code, not as a thrown error.
 */
export class StaffService {
  constructor(private readonly services: AppServices) {}

  session(): boolean {
    return this.services.merchantSession.load() !== null;
  }

  /** The seller's active reviewers, oldest first, with their stores and their check counts. */
  async list(): Promise<StaffResult<readonly MerchantStaffReviewerDto[]>> {
    if (!this.session()) return { ok: false, error: 'session' };
    const result = await this.wrap(this.services.merchantApi.listStaff());
    return result.ok ? { ok: true, value: result.value.reviewers } : result;
  }

  /** Every store the seller owns: the checkbox list of both sheets, never another seller's. */
  async stores(): Promise<StaffResult<readonly MerchantStoreDto[]>> {
    if (!this.session()) return { ok: false, error: 'session' };
    const result = await this.wrap(this.services.merchantApi.listStores());
    return result.ok ? { ok: true, value: result.value.stores } : result;
  }

  /** Creates the reviewer account and its store assignments in one request. */
  create(input: CreateReviewerRequest): Promise<StaffResult<MerchantStaffReviewerDto>> {
    return this.wrap(this.services.merchantApi.createStaff(input));
  }

  /** Replaces this seller's assignments of one reviewer, keeping the response as the truth. */
  assign(reviewerId: string, storeIds: readonly string[]): Promise<StaffResult<MerchantStaffReviewerDto>> {
    return this.wrap(this.services.merchantApi.assignStaffStores(reviewerId, storeIds));
  }

  /** Removes the reviewer: the API ends its sessions and disables the account. */
  async remove(reviewerId: string): Promise<StaffResult<true>> {
    const result = await this.wrap(this.services.merchantApi.removeStaff(reviewerId));
    return result.ok ? { ok: true, value: true } : result;
  }

  /**
   * Normalises an `ApiResult` into the screen's result. A session failure is terminal for the
   * screen: the hint is cleared here, and the caller navigates.
   */
  private async wrap<T>(pending: Promise<ApiResult<T>>): Promise<StaffResult<T>> {
    const result = await pending;
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { ok: false, error: 'session' };
      }
      return { ok: false, error: 'failed', failure: apiError(result.error, result.status, result) };
    }
    return { ok: true, value: result.value };
  }
}
