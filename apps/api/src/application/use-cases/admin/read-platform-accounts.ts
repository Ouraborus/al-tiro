import type { Merchant, MerchantId, Store, StoreId } from '@al-tiro/domain';
import type { MerchantRepository } from '../../ports/repositories/merchant-repository.js';
import type { ReviewerAssignmentRepository } from '../../ports/repositories/reviewer-assignment-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import { maskEmail, maskName } from './read-platform-overview.js';

/** A seller account: the contact support needs and every store it owns. */
export interface PlatformSellerAccount {
  readonly id: MerchantId;
  readonly name: string;
  readonly email: string;
  readonly createdAt: Date;
  /** The seller's stores, sorted by name (id as tiebreak). A seller with none answers `[]`. */
  readonly stores: readonly Store[];
}

/** A store a reviewer may verify in, sorted by name. */
export interface PlatformReviewerStore {
  readonly id: StoreId;
  readonly name: string;
}

/** A reviewer account: staff of a seller (#336), with the stores it may verify in. */
export interface PlatformReviewerAccount {
  readonly id: MerchantId;
  readonly name: string;
  readonly email: string;
  /** The seller that created the reviewer; `null` only for a legacy reviewer row. */
  readonly employerId: MerchantId | null;
  /** Removed by its seller: it cannot sign in, but support must see it. */
  readonly disabled: boolean;
  readonly stores: readonly PlatformReviewerStore[];
}

/**
 * The read-only account directory behind `/admin` (#344): every seller with its stores and every
 * reviewer with its employer and assigned stores, plus a count of buyers.
 *
 * Admin is an observer (ADR-0020): this use case reads through the repositories the rest of the
 * product already uses (`MerchantRepository.list`, `StoreRepository.list` and
 * `ReviewerAssignmentRepository.storesOf`) and mutates nothing. Buyers are only counted: listing
 * them would publish shopper data the support case never asks for. No credential is loaded: the
 * account snapshot only carries identity and role, never a password hash, a session token or a
 * payment-provider secret.
 *
 * Both lists are sorted by name (case-insensitive, id as tiebreak) so the panel's order is stable
 * across reads and the client-side filter never reshuffles rows.
 */
export class ReadPlatformAccounts {
  constructor(private readonly deps: ReadPlatformAccountsDependencies) {}

  /** Full name and email for a demo account; first name, initial and masked email otherwise. */
  private contact(account: Merchant): { readonly name: string; readonly email: string } {
    if (this.deps.demoAccountIds.includes(account.id)) return { name: account.name, email: account.email };
    return { name: maskName(account.name), email: maskEmail(account.email) };
  }

  async execute(): Promise<PlatformAccounts> {
    const [merchants, stores] = await Promise.all([this.deps.merchants.list(), this.deps.stores.list()]);
    const storesById = new Map<StoreId, Store>(stores.map((store) => [store.id, store]));

    const sellers = merchants
      .filter((merchant) => merchant.role === 'seller')
      .sort(byAccountName)
      .map((seller): PlatformSellerAccount => ({
        id: seller.id,
        ...this.contact(seller),
        createdAt: seller.createdAt,
        // Archived stores are listed apart in the overview (#385), not as a seller's live stores.
        stores: stores
          .filter((store) => store.merchantId === seller.id && !store.isArchived)
          .sort(byStoreName),
      }));

    const reviewerViews = await Promise.all(
      merchants
        .filter((merchant) => merchant.role === 'reviewer')
        .sort(byAccountName)
        .map(async (reviewer): Promise<PlatformReviewerAccount> => {
          const assigned = await this.deps.reviewerAssignments.storesOf(reviewer.id);
          return {
            id: reviewer.id,
            ...this.contact(reviewer),
            employerId: reviewer.employerId,
            disabled: reviewer.isDisabled,
            stores: assigned
              .map((store) => storesById.get(store))
              .filter((store): store is Store => store !== undefined)
              .sort(byStoreName)
              .map((store) => ({ id: store.id, name: store.name })),
          };
        }),
    );

    return {
      sellers,
      reviewers: reviewerViews,
      buyers: { count: merchants.filter((merchant) => merchant.role === 'buyer').length },
    };
  }
}

export interface ReadPlatformAccountsDependencies {
  readonly merchants: MerchantRepository;
  readonly stores: StoreRepository;
  readonly reviewerAssignments: ReviewerAssignmentRepository;
  /**
   * The fictional demo accounts, the only names and emails shown in full. The admin password is
   * published for the judges (#359), so every real account is masked like the overview (#300).
   */
  readonly demoAccountIds: readonly MerchantId[];
}

/** The account directory, split by the two roles support works with (#344). */
export interface PlatformAccounts {
  readonly sellers: readonly PlatformSellerAccount[];
  readonly reviewers: readonly PlatformReviewerAccount[];
  readonly buyers: { readonly count: number };
}

/** Case-insensitive name, then id, so equal names never swap between reads. */
function byAccountName(left: Merchant, right: Merchant): number {
  return compareText(left.name, right.name) || compareText(left.id, right.id);
}

/** Case-insensitive store name, then id: the seller screen and the admin directory agree. */
function byStoreName(left: Store, right: Store): number {
  return compareText(left.name, right.name) || compareText(left.id, right.id);
}

/** A fixed code-point comparison: the order never depends on the machine's locale or ICU build. */
function compareText(left: string, right: string): number {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  return a < b ? -1 : a > b ? 1 : 0;
}
