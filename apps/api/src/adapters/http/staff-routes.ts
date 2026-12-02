import { ENDPOINTS, StaffSignInRequest, VerifyReceiptRequest } from '@al-tiro/contracts';
import { Router, type Request } from 'express';
import type { StaffAuthenticator } from '../../application/ports/staff-authenticator.js';
import type { StaffSignIn } from '../../application/use-cases/staff/staff-sign-in.js';
import type { VerifyReceipt } from '../../application/use-cases/verify-receipt/verify-receipt.js';
import { verificationToDto } from './dto-mappers.js';
import { body, route, sendError } from './http-support.js';

export interface StaffRoutesDependencies {
  readonly auth: StaffAuthenticator;
  readonly signIn: StaffSignIn;
  readonly verifyReceipt: VerifyReceipt;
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
    const result = await deps.signIn.execute({ storeCode: input.storeCode, pin: input.pin });
    if (!result.ok) return sendError(res, result.error, 'Wrong store code or PIN');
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

  return router;
}
