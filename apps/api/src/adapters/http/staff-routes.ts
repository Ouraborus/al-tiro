import {
  ENDPOINTS,
  RECENT_DIFFERENCES_DEFAULT_LIMIT,
  RecentDifferencesQuery,
  RecordCheckRequest,
  StaffStoreQuery,
  VerifyReceiptRequest,
} from '@al-tiro/contracts';
import { receiptId, type StoreId } from '@al-tiro/domain';
import { Router, type Request, type Response } from 'express';
import type { StaffAuthenticator, StaffIdentity } from '../../application/ports/staff-authenticator.js';
import type { ReceiptRepository } from '../../application/ports/repositories/receipt-repository.js';
import type { StoreRepository } from '../../application/ports/repositories/store-repository.js';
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
import { body, enforceMerchantCsrf, merchantCredential, query, route, sendError } from './http-support.js';

export interface StaffRoutesDependencies {
  readonly auth: StaffAuthenticator;
  /** The reviewer's stores, so the staff home can greet them with their names. */
  readonly stores: StoreRepository;
  /** The receipt a quick check is about: its own store scopes the check (#339). */
  readonly receipts: ReceiptRepository;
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
 * The account session (cookie or bearer) is the only staff credential (ADR-0020): there is no
 * separate staff token and no PIN sign-in. A cookie-sourced mutation must carry the CSRF header,
 * exactly like a seller's mutation: the reviewer's session is the same ambient credential
 * (ADR-0011, ADR-0020).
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

/**
 * The store a store-scoped staff read is about (#336). A reviewer with one assigned store may
 * omit `?storeId=`; one with several must name it; one with none has nothing to read. A named
 * store the reviewer is not assigned answers `403`, never another store's data.
 */
function targetStore(res: Response, staff: StaffIdentity, requested: string | undefined): StoreId | null {
  if (requested !== undefined) {
    const id = requested as StoreId;
    if (!staff.storeIds.includes(id)) {
      sendError(res, 'forbidden', 'This reviewer is not assigned to that store');
      return null;
    }
    return id;
  }
  if (staff.storeIds.length === 1) {
    const only = staff.storeIds[0];
    if (only !== undefined) return only;
  }
  sendError(res, 'store-required', 'Select one of the reviewer stores with ?storeId=');
  return null;
}

export function staffRoutes(deps: StaffRoutesDependencies): Router {
  const router = Router();

  router.get(route(ENDPOINTS.staffMe), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const stores = await Promise.all(staff.storeIds.map((id) => deps.stores.findById(id)));
    const view = stores
      .filter((store): store is NonNullable<typeof store> => store !== null)
      .map((store) => ({ id: store.id, name: store.name }))
      .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    res.set('cache-control', 'no-store').json({ stores: view });
  });

  router.post(route(ENDPOINTS.verifyReceipt), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const input = body(VerifyReceiptRequest, req, res);
    if (!input) return;
    const result = await deps.verifyReceipt.execute({
      qrToken: input.qrToken,
      staffStoreIds: staff.storeIds,
      scanId: input.scanId,
    });
    // The verdict names the receipt's store (#339). A verdict without purchase details has no
    // store to name; a store that vanished keeps the pass readable with an empty name.
    const store = result.receipt === null ? null : await deps.stores.findById(result.receipt.storeId);
    res.set('cache-control', 'no-store').json(verificationToDto(result, store?.name ?? null));
  });

  router.get(route(ENDPOINTS.getAuditSummary), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const input = query(StaffStoreQuery, req, res);
    if (!input) return;
    const store = targetStore(res, staff, input.storeId);
    if (store === null) return;
    res.set('cache-control', 'no-store').json(await deps.readAuditSummary.execute(store));
  });

  router.get(route(ENDPOINTS.getRecentDifferences), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const input = query(RecentDifferencesQuery, req, res);
    if (!input) return;
    const store = targetStore(res, staff, input.storeId);
    if (store === null) return;
    // Store-scoped by the credential: one store's staff never sees another store's differences,
    // and the query is bounded by the retention window inside the use case.
    const recent = await deps.readRecentDifferences.execute(
      store,
      input.limit ?? RECENT_DIFFERENCES_DEFAULT_LIMIT,
    );
    res.set('cache-control', 'no-store').json(recentDifferencesToDto(recent));
  });

  router.get(route(ENDPOINTS.getStaffReceipt), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const input = query(StaffStoreQuery, req, res);
    if (!input) return;
    const store = targetStore(res, staff, input.storeId);
    if (store === null) return;
    let id: ReturnType<typeof receiptId>;
    try {
      id = receiptId(String(req.params['receiptId']));
    } catch {
      return sendError(res, 'receipt-not-found', 'Unknown receipt for this store');
    }
    // An unknown receipt and another store's receipt answer the same 404: no existence leak.
    const receipt = await deps.readStaffReceipt.execute({ receiptId: id, staffStoreId: store });
    if (!receipt) return sendError(res, 'receipt-not-found', 'Unknown receipt for this store');
    res.set('cache-control', 'no-store').json(staffReceiptToDto(receipt));
  });

  router.get(route(ENDPOINTS.staffNeedsReviewPayments), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const input = query(StaffStoreQuery, req, res);
    if (!input) return;
    const store = targetStore(res, staff, input.storeId);
    if (store === null) return;
    // Store-scoped by the credential: one store's staff never sees another store's payments.
    res
      .set('cache-control', 'no-store')
      .json(needsReviewPaymentsToDto(await deps.listNeedsReviewPayments.execute(store)));
  });

  router.post(route(ENDPOINTS.recordAuditCheck), async (req, res) => {
    const staff = await staffIdentity(req, res, deps);
    if (!staff) return;
    const input = query(StaffStoreQuery, req, res);
    if (!input) return;
    const check = body(RecordCheckRequest, req, res);
    if (!check) return;
    let id: ReturnType<typeof receiptId>;
    try {
      id = receiptId(check.receiptId);
    } catch {
      return sendError(res, 'receipt-not-found', 'Unknown receipt for this store');
    }
    // The quick check follows a scan: the receipt says which store the check belongs to, so a
    // multi-store account does not have to send `?storeId=` (#339). A named store still wins and
    // is validated against the assignment, exactly like the store-scoped reads.
    let store: StoreId | null;
    if (input.storeId !== undefined) {
      store = targetStore(res, staff, input.storeId);
      if (store === null) return;
    } else if (staff.storeIds.length === 1) {
      // The single-store default every other staff read already applies.
      store = targetStore(res, staff, undefined);
      if (store === null) return;
    } else {
      const receipt = await deps.receipts.findById(id);
      if (receipt === null || !staff.storeIds.includes(receipt.storeId)) {
        return sendError(res, 'receipt-not-found', 'Unknown receipt for this store');
      }
      store = receipt.storeId;
    }
    const summary = await deps.recordAuditCheck.execute({
      receiptId: id,
      staffStoreId: store,
      outcome: check.outcome,
      // The account session is the staff credential: the check keeps the id of whoever verified,
      // a reviewer or the seller who owns the store (#337). The historical staff-token column
      // stays null.
      reviewerAccountId: staff.accountId,
      staffTokenId: null,
    });
    if (!summary) return sendError(res, 'receipt-not-found', 'Unknown receipt for this store');
    res.set('cache-control', 'no-store').json(summary);
  });

  return router;
}
