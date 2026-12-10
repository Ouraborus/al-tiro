import { err, ok, type Merchant, type MerchantId, type Result } from '@al-tiro/domain';
import type { MerchantRepository } from '../../../ports/repositories/merchant-repository.js';

/**
 * Loads a reviewer only when it is staff of the signed-in seller (#336). Another seller's
 * reviewer — and a disabled one — answer exactly like an unknown id (`not-found`): the API never
 * reveals that someone else's staff exists, and a removed account is gone for its seller too.
 */
export async function findOwnedReviewer(
  merchants: MerchantRepository,
  sellerId: MerchantId,
  reviewerId: MerchantId,
): Promise<Result<Merchant, 'not-found'>> {
  const reviewer = await merchants.findById(reviewerId);
  if (
    reviewer === null ||
    reviewer.role !== 'reviewer' ||
    reviewer.employerId !== sellerId ||
    reviewer.isDisabled
  ) {
    return err('not-found');
  }
  return ok(reviewer);
}
