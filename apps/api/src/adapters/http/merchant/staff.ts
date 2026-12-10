import {
  AssignReviewerStoresRequest,
  CreateReviewerRequest,
  ENDPOINTS,
  type ErrorCode,
} from '@al-tiro/contracts';
import { merchantId, storeId, type MerchantId } from '@al-tiro/domain';
import { Router, type Request, type Response } from 'express';
import type { MerchantAuthenticator } from '../../../application/ports/merchant-authenticator.js';
import type { AuthThrottle } from '../../../application/services/auth-throttle.js';
import type {
  AssignReviewerStores,
  AssignReviewerStoresError,
} from '../../../application/use-cases/merchant/staff/assign-reviewer-stores.js';
import type {
  CreateReviewer,
  CreateReviewerError,
} from '../../../application/use-cases/merchant/staff/create-reviewer.js';
import type { ListStaff } from '../../../application/use-cases/merchant/staff/list-staff.js';
import type { RemoveReviewer } from '../../../application/use-cases/merchant/staff/remove-reviewer.js';
import { merchantStaffListToDto, merchantStaffToDto } from '../dto-mappers.js';
import { body, route, sellerIdentity, sendError, sendRateLimited } from '../http-support.js';

/** Domain errors the API reports from the create/reassign use cases (#336). */
const CREATE_ERRORS: Record<CreateReviewerError, ErrorCode> = {
  'invalid-name': 'validation-failed',
  'invalid-email': 'validation-failed',
  'invalid-password': 'validation-failed',
  'email-in-use': 'email-in-use',
  'store-not-found': 'store-not-found',
};

const ASSIGN_ERRORS: Record<AssignReviewerStoresError, ErrorCode> = {
  'not-found': 'not-found',
  'store-not-found': 'store-not-found',
};

export interface MerchantStaffRouterDependencies {
  readonly auth: MerchantAuthenticator;
  readonly listStaff: ListStaff;
  readonly createReviewer: CreateReviewer;
  readonly assignReviewerStores: AssignReviewerStores;
  readonly removeReviewer: RemoveReviewer;
  /** Creates a reviewer with scrypt and an account, so it shares the sign-up throttle (#336). */
  readonly throttle: AuthThrottle;
}

/**
 * Reads `:reviewerId`; a malformed id answers `not-found` exactly like another seller's reviewer
 * so the route never reveals which ids exist.
 */
function reviewerParam(req: Request, res: Response): MerchantId | null {
  try {
    return merchantId(String(req.params['reviewerId']));
  } catch {
    sendError(res, 'not-found', 'Unknown reviewer for this seller');
    return null;
  }
}

/**
 * The seller's review staff (#336): list, create, reassign stores and remove. Every route is
 * seller-only: buyers, reviewers and admins get `403` from `sellerIdentity`, and the use cases
 * re-check that the reviewer belongs to this seller. CSRF applies to cookie mutations like every
 * other merchant route.
 */
export function merchantStaffRouter(deps: MerchantStaffRouterDependencies): Router {
  const router = Router();

  const seller = (req: Request, res: Response) => sellerIdentity(req, res, deps.auth);

  router.get(route(ENDPOINTS.merchantStaff), async (req, res) => {
    const account = await seller(req, res);
    if (!account) return;
    const reviewers = await deps.listStaff.execute({ sellerId: account.id });
    res.set('cache-control', 'no-store').json(merchantStaffListToDto(reviewers));
  });

  router.post(route(ENDPOINTS.createMerchantStaff), async (req, res) => {
    const account = await seller(req, res);
    if (!account) return;
    const input = body(CreateReviewerRequest, req, res);
    if (!input) return;
    // Same bucket as sign-up: creating an account spends scrypt CPU and creates a credential.
    const decision = await deps.throttle.checkMerchantSignUp(req.ip ?? null);
    if (!decision.allowed) return sendRateLimited(res, decision.retryAfterSeconds);
    await deps.throttle.countMerchantSignUpAttempt(req.ip ?? null);

    const result = await deps.createReviewer.execute({
      sellerId: account.id,
      name: input.name,
      email: input.email,
      temporaryPassword: input.temporaryPassword,
      storeIds: input.storeIds.map((id) => storeId(String(id))),
    });
    if (!result.ok) return sendError(res, CREATE_ERRORS[result.error], 'Could not create the reviewer');
    res.status(201).set('cache-control', 'no-store').json(merchantStaffToDto(result.value));
  });

  router.put(route(ENDPOINTS.assignMerchantStaffStores), async (req, res) => {
    const account = await seller(req, res);
    if (!account) return;
    const reviewer = reviewerParam(req, res);
    if (!reviewer) return;
    const input = body(AssignReviewerStoresRequest, req, res);
    if (!input) return;

    const result = await deps.assignReviewerStores.execute({
      sellerId: account.id,
      reviewerId: reviewer,
      storeIds: input.storeIds.map((id) => storeId(String(id))),
    });
    if (!result.ok)
      return sendError(res, ASSIGN_ERRORS[result.error], 'Could not assign the reviewer stores');
    res.set('cache-control', 'no-store').json(merchantStaffToDto(result.value));
  });

  router.delete(route(ENDPOINTS.removeMerchantStaff), async (req, res) => {
    const account = await seller(req, res);
    if (!account) return;
    const reviewer = reviewerParam(req, res);
    if (!reviewer) return;

    const result = await deps.removeReviewer.execute({ sellerId: account.id, reviewerId: reviewer });
    if (!result.ok) return sendError(res, 'not-found', 'Unknown reviewer for this seller');
    res.status(204).set('cache-control', 'no-store').end();
  });

  return router;
}
