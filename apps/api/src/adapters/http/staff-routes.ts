import { ENDPOINTS, RecordCheckRequest, StaffSignInRequest, VerifyReceiptRequest } from '@al-tiro/contracts';
import { receiptId } from '@al-tiro/domain';
import { Router, type Request } from 'express';
import type { StaffAuthenticator } from '../../application/ports/staff-authenticator.js';
import type { AuthThrottle } from '../../application/services/auth-throttle.js';
import type { StaffSignIn } from '../../application/use-cases/staff/staff-sign-in.js';
import type { ReadAuditSummary } from '../../application/use-cases/audit/read-audit-summary.js';
import type { RecordAuditCheck } from '../../application/use-cases/audit/record-audit-check.js';
import type { ListNeedsReviewPayments } from '../../application/use-cases/payments/list-needs-review-payments.js';
import type { VerifyReceipt } from '../../application/use-cases/verify-receipt/verify-receipt.js';
import { needsReviewPaymentsToDto, verificationToDto } from './dto-mappers.js';
import { body, route, sendError, sendRateLimited } from './http-support.js';

export interface StaffRoutesDependencies {
  readonly auth: StaffAuthenticator;
  readonly signIn: StaffSignIn;
  /** Rate limiting for the anonymous PIN route (#110). */
  readonly throttle: AuthThrottle;
  readonly verifyReceipt: VerifyReceipt;
  readonly recordAuditCheck: RecordAuditCheck;
  readonly readAuditSummary: ReadAuditSummary;
  /** Rejected settlements of this store, for the operations surface (#180). */
  readonly listNeedsReviewPayments: ListNeedsReviewPayments;
}

const bearer = (req: Request): string | null => {
  const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '');
  return match?.[1]?.trim() ?? null;
};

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

  router.post(route(ENDPOINTS.verifyReceipt), async (req, res) => {
    const credential = bearer(req);
    const staff = credential ? await deps.auth.authenticate(credential) : null;
    if (!staff) return sendError(res, 'unauthorized', 'Missing or invalid staff credential');
    const input = body(VerifyReceiptRequest, req, res);
    if (!input) return;
    const result = await deps.verifyReceipt.execute({ qrToken: input.qrToken, staffStoreId: staff.storeId });
    res.set('cache-control', 'no-store').json(verificationToDto(result));
  });

  router.get(route(ENDPOINTS.getAuditSummary), async (req, res) => {
    const credential = bearer(req);
    const staff = credential ? await deps.auth.authenticate(credential) : null;
    if (!staff) return sendError(res, 'unauthorized', 'Missing or invalid staff credential');
    res.set('cache-control', 'no-store').json(await deps.readAuditSummary.execute(staff.storeId));
  });

  router.get(route(ENDPOINTS.staffNeedsReviewPayments), async (req, res) => {
    const credential = bearer(req);
    const staff = credential ? await deps.auth.authenticate(credential) : null;
    if (!staff) return sendError(res, 'unauthorized', 'Missing or invalid staff credential');
    // Store-scoped by the credential: one store's staff never sees another store's payments.
    res
      .set('cache-control', 'no-store')
      .json(needsReviewPaymentsToDto(await deps.listNeedsReviewPayments.execute(staff.storeId)));
  });

  router.post(route(ENDPOINTS.recordAuditCheck), async (req, res) => {
    const credential = bearer(req);
    const staff = credential ? await deps.auth.authenticate(credential) : null;
    if (!staff) return sendError(res, 'unauthorized', 'Missing or invalid staff credential');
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
