import {
  Merchant,
  isValidMerchantEmail,
  merchantId,
  normalizeMerchantEmail,
  type Clock,
  type IdGenerator,
  type MerchantError,
  type MerchantId,
  type Result,
  type StoreId,
} from '@al-tiro/domain';
import { MIN_MERCHANT_PASSWORD_LENGTH } from '@al-tiro/contracts';
import type { Logger } from '../../../ports/logger.js';
import type { PasswordHasher } from '../../../ports/password-hasher.js';
import { EmailInUseError, type MerchantRepository } from '../../../ports/repositories/merchant-repository.js';
import type { ReviewerAssignmentRepository } from '../../../ports/repositories/reviewer-assignment-repository.js';
import type { StoreRepository } from '../../../ports/repositories/store-repository.js';
import { findOwnedStore } from '../store-access.js';
import { reviewerStoresView, type ReviewerView } from './reviewer-view.js';

export type CreateReviewerError =
  'invalid-name' | 'invalid-email' | 'invalid-password' | 'email-in-use' | 'store-not-found';

const DOMAIN_ERRORS: Partial<Record<MerchantError, CreateReviewerError>> = {
  'invalid-name': 'invalid-name',
  'invalid-email': 'invalid-email',
  'invalid-password': 'invalid-password',
  'invalid-employer': 'invalid-password',
};

export interface CreateReviewerInput {
  readonly sellerId: MerchantId;
  readonly name: string;
  readonly email: string;
  /** The first password the seller hands to the reviewer; hashed, never logged or returned. */
  readonly temporaryPassword: string;
  /** May be empty: a reviewer with no store cannot verify anything yet. */
  readonly storeIds: readonly StoreId[];
}

export interface CreateReviewerDependencies {
  readonly merchants: MerchantRepository;
  readonly reviewerAssignments: ReviewerAssignmentRepository;
  readonly stores: StoreRepository;
  readonly passwords: PasswordHasher;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Creates a reviewer as staff of the signed-in seller (#336).
 *
 * The account is a normal `reviewer` account with `employerId` = the seller and no store of its
 * own; the stores it may verify in are assignments. Every requested store must be owned by this
 * seller (`store-not-found` otherwise, exactly like an unknown id: no existence leak). The
 * temporary password is validated against the sign-up minimum, hashed, and never logged.
 */
export class CreateReviewer {
  constructor(private readonly deps: CreateReviewerDependencies) {}

  async execute(input: CreateReviewerInput): Promise<Result<ReviewerView, CreateReviewerError>> {
    const email = normalizeMerchantEmail(input.email);
    if (!isValidMerchantEmail(email)) return { ok: false, error: 'invalid-email' };
    if (input.temporaryPassword.length < MIN_MERCHANT_PASSWORD_LENGTH) {
      return { ok: false, error: 'invalid-password' };
    }
    if ((await this.deps.merchants.findByEmail(email)) !== null) {
      return { ok: false, error: 'email-in-use' };
    }
    for (const store of input.storeIds) {
      if (!(await findOwnedStore(this.deps.stores, input.sellerId, store)).ok) {
        return { ok: false, error: 'store-not-found' };
      }
    }

    const now = this.deps.clock.now();
    const password = await this.deps.passwords.hash(input.temporaryPassword);
    const account = Merchant.register({
      id: merchantId(this.deps.ids.next()),
      name: input.name,
      email,
      password,
      role: 'reviewer',
      employerId: input.sellerId,
      now,
    });
    if (!account.ok) return { ok: false, error: DOMAIN_ERRORS[account.error] ?? 'invalid-name' };

    try {
      await this.deps.merchants.save(account.value);
    } catch (error) {
      if (error instanceof EmailInUseError) return { ok: false, error: 'email-in-use' };
      throw error;
    }
    await this.deps.reviewerAssignments.replace(account.value.id, input.storeIds, input.sellerId, now);

    // Ids only: the email and the password never reach the logs.
    this.deps.logger.info('reviewer created', {
      reviewerId: account.value.id,
      sellerId: input.sellerId,
    });

    return {
      ok: true,
      value: {
        id: account.value.id,
        name: account.value.name,
        email: account.value.email,
        stores: await reviewerStoresView(this.deps.stores, input.storeIds),
        checksInWindow: 0,
        createdAt: account.value.createdAt,
      },
    };
  }
}
