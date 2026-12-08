import {
  ENDPOINTS,
  RECENT_DIFFERENCES_DEFAULT_LIMIT,
  RecentDifferencesQuery,
  RecordCheckRequest,
  StaffSignInRequest,
  VerifyReceiptRequest,
} from '@al-tiro/contracts';
import { receiptId } from '@al-tiro/domain';
import { Router, type Request, type Response } from 'express';
import type { StaffAuthenticator, StaffIdentity } from '../../application/ports/staff-authenticator.js';
import type { StoreRepository } from '../../application/ports/repositories/store-repository.js';
import type { AuthThrottle } from '../../application/services/auth-throttle.js';
import type { StaffSignIn } from '../../application/use-cases/staff/staff-sign-in.js';
import type { ReadAuditSummary } from '../../application/use-cases/audit/read-audit-summary.js';
import type { ReadRecentDifferences } from '../../application/use-cases/audit/read-recent-differences.js';
import type { ReadStaffReceipt } from '../../application/use-cases/audit/read-staff-receipt.js';
import type { RecordAuditCheck } from '../../application/use-cases/audit/record-audit-check.js';
import type { ListNeedsReviewPayments } from '../../application/use-cases/payments/list-needs-review-payments.js';
import type { VerifyReceipt } from '../../application/use-cases/verify-receipt/verify-receipt.js';
import {
  needsReviewPaymentsToDto,
  recentDifferencesToDto,
  staffReceiptToDto,
  verificationToDto,
} from './dto-mappers.js';
import {
  body,
  enforceMerchantCsrf,
  merchantCredential,
  query,
  route,
  sendError,
  sendRateLimited,
} from './http-support.js';

export interface StaffRoutesDependencies {
  readonly auth: StaffAuthenticator;
  /** The reviewer's store, so the staff home can greet them with its name. */
  readonly stores: StoreRepository;
  readonly signIn: StaffSignIn;
  /** Rate limiting for the anonymous PIN route (#110). */
  readonly throttle: AuthThrottle;
  readonly verifyReceipt: VerifyReceipt;
  readonly recordAuditCheck: RecordAuditCheck;
  readonly readAuditSummary: ReadAuditSummary;
  /** The last differences of the store, with the amount behind each one (#85). */
  readonly readRecentDifferences: ReadRecentDifferences;
  /** The basket lines behind one difference, so the panel can show what the verify screen shows. */
  readonly readStaffReceipt: ReadStaffReceipt;
  /** Rejected settlements of this store, for the operations surface (#180). */
  readonly listNeedsReviewPayments: ListNeedsReviewPayments;
}

/**
 * The account session (cookie or bearer) or a legacy staff token, whichever the caller sent.
 * A cookie-sourced mutation must carry the CSRF header, exactly like a seller's mutation: the
 * reviewer's session is the same ambient credential (ADR-0011, ADR-0020).
 */
async function staffIdentity(
  req: Request,
  res: Response,
  deps: StaffRoutesDependencies,
): Promise<StaffIdentity | null> {
  const credential = merchantCredential(req);
  if (!credential) {
    sendError(res, 'unauthorized', 'Missing or invalid staff credential');
    return null;
  }
  if (!enforceMerchantCsrf(req, res, credential.source)) return null;
  const staff = await deps.auth.authenticate(credential.token);
  if (!staff) {
    sendError(res, 'unauthorized', 'Missing or invalid staff credential');
    return null;
  }
  return staff;
}

export function staffRoutes(deps: StaffRoutesDependencies): Router {
  const router = Router();

  router.post(route(ENDPOINTS.staffSignIn), async (req, res) => {
    const input = body(StaffSignInRequest, req, res);
    if (!input) return;
    const decision = await deps.throttle.checkStaffSignIn(input.storeCode, req.ip ?? null);
    if (!decision.allowed) return sendRateLimited(res, decision.retryAfterSeconds);
    const result = await deps.signIn.execute({ storeCode: input.storeCode, pin: input.pin });
    if (!result.ok) {
      await deps.throttle.registerStaffSignInFailure(input.storeCode, req.ip ?? null);
      return sendError(res, result.error, 'Wrong store code or PIN');
    }
    // The PIN was proved: the store code identity starts fresh, while the IP keeps its count.
    await deps.throttle.clearStaffSignIn(input.storeCode);
    res.set('cache-control', 'no-store').json({
      token: result.value.token,
      store: { id: result.value.store.id, name: result.value.store.name },
    });
  });

  router.get(route(ENDPOINTS.staffMe), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const store = await deps.stores.findById(staff.storeId);
    if (!store) return sendError(res, 'not-found', 'The reviewer store no longer exists');
    res.set('cache-control', 'no-store').json({ store: { id: store.id, name: store.name } });
  });

  router.post(route(ENDPOINTS.verifyReceipt), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const input = body(VerifyReceiptRequest, req, res);
    if (!input) return;
    const result = await deps.verifyReceipt.execute({ qrToken: input.qrToken, staffStoreId: staff.storeId });
    res.set('cache-control', 'no-store').json(verificationToDto(result));
  });

  router.get(route(ENDPOINTS.getAuditSummary), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    res.set('cache-control', 'no-store').json(await deps.readAuditSummary.execute(staff.storeId));
  });

  router.get(route(ENDPOINTS.getRecentDifferences), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const input = query(RecentDifferencesQuery, req, res);
    if (!input) return;
    // Store-scoped by the credential: one store's staff never sees another store's differences,
    // and the query is bounded by the retention window inside the use case.
    const recent = await deps.readRecentDifferences.execute(
      staff.storeId,
      input.limit ?? RECENT_DIFFERENCES_DEFAULT_LIMIT,
    );
    res.set('cache-control', 'no-store').json(recentDifferencesToDto(recent));
  });

  router.get(route(ENDPOINTS.getStaffReceipt), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    let id: ReturnType<typeof receiptId>;
    try {
      id = receiptId(String(req.params['receiptId']));
    } catch {
      return sendError(res, 'receipt-not-found', 'Unknown receipt for this store');
    }
    // An unknown receipt and another store's receipt answer the same 404: no existence leak.
    const receipt = await deps.readStaffReceipt.execute({ receiptId: id, staffStoreId: staff.storeId });
    if (!receipt) return sendError(res, 'receipt-not-found', 'Unknown receipt for this store');
    res.set('cache-control', 'no-store').json(staffReceiptToDto(receipt));
  });

  router.get(route(ENDPOINTS.staffNeedsReviewPayments), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    // Store-scoped by the credential: one store's staff never sees another store's payments.
    res
      .set('cache-control', 'no-store')
      .json(needsReviewPaymentsToDto(await deps.listNeedsReviewPayments.execute(staff.storeId)));
  });

  router.post(route(ENDPOINTS.recordAuditCheck), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const input = body(RecordCheckRequest, req, res);
    if (!input) return;
    let id: ReturnType<typeof receiptId>;
    try {
      id = receiptId(input.receiptId);
    } catch {
      return sendError(res, 'receipt-not-found', 'Unknown receipt for this store');
    }
    const summary = await deps.recordAuditCheck.execute({
      receiptId: id,
      staffStoreId: staff.storeId,
      outcome: input.outcome,
      // Which staff token performed the check (#191); null for the env bootstrap token.
      staffTokenId: staff.tokenId ?? null,
    });
    if (!summary) return sendError(res, 'receipt-not-found', 'Unknown receipt for this store');
    res.set('cache-control', 'no-store').json(summary);
  });

  return router;
}
