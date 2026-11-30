import { ENDPOINTS, VerifyReceiptRequest } from '@al-tiro/contracts';
import { Router, type Request } from 'express';
import type { StaffAuthenticator } from '../../application/ports/staff-authenticator.js';
import type { VerifyReceipt } from '../../application/use-cases/verify-receipt/verify-receipt.js';
import { verificationToDto } from './dto-mappers.js';
import { body, route, sendError } from './http-support.js';

export interface StaffRoutesDependencies {
  readonly auth: StaffAuthenticator;
  readonly verifyReceipt: VerifyReceipt;
}

const bearer = (req: Request): string | null => {
  const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '');
  return match?.[1]?.trim() ?? null;
};

export function staffRoutes(deps: StaffRoutesDependencies): Router {
  const router = Router();

  router.post(route(ENDPOINTS.verifyReceipt), async (req, res) => {
    const credential = bearer(req);
    const staff = credential ? await deps.auth.authenticate(credential) : null;
    if (!staff) return sendError(res, 'unauthorized', 'Missing or invalid staff credential');
    const input = body(VerifyReceiptRequest, req, res);
    if (!input) return;
    const result = await deps.verifyReceipt.execute({ qrToken: input.qrToken, staffStoreId: staff.storeId });
    res.set('cache-control', 'no-store').json(verificationToDto(result));
  });

  return router;
}
