import {
  ConnectPaymentAccountRequest,
  ENDPOINTS,
  RotatePaymentAccountRequest,
  type ErrorCode,
} from '@al-tiro/contracts';
import { Router, type Request } from 'express';
import type { Store, StoreId } from '@al-tiro/domain';
import type { LivePaymentsPolicy } from '../../../application/ports/live-payments-policy.js';
import type { MerchantAuthenticator } from '../../../application/ports/merchant-authenticator.js';
import type {
  ConnectPaymentAccount,
  ConnectPaymentAccountError,
} from '../../../application/use-cases/merchant/connect-payment-account.js';
import type {
  DisconnectPaymentAccount,
  DisconnectPaymentAccountError,
} from '../../../application/use-cases/merchant/disconnect-payment-account.js';
import type { ReadPaymentAccount } from '../../../application/use-cases/merchant/read-payment-account.js';
import type {
  RefreshPaymentAccount,
  RefreshPaymentAccountError,
} from '../../../application/use-cases/merchant/refresh-payment-account.js';
import type {
  RotatePaymentAccount,
  RotatePaymentAccountError,
} from '../../../application/use-cases/merchant/rotate-payment-account.js';
import { paymentAccountToDto } from '../dto-mappers.js';
import { body, sellerIdentity, route, sendError, storeParam, webhookUrlFor } from '../http-support.js';

const CONNECT_ERRORS: Record<ConnectPaymentAccountError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'fixture-store-managed': 'fixture-store-managed',
  'validation-failed': 'validation-failed',
  'payment-rejected': 'payment-rejected',
  'payment-provider-unavailable': 'payment-provider-unavailable',
  'internal-error': 'internal-error',
};

const REFRESH_ERRORS: Record<RefreshPaymentAccountError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'fixture-store-managed': 'fixture-store-managed',
  'store-not-connected': 'store-not-connected',
  'payment-provider-unavailable': 'payment-provider-unavailable',
  'internal-error': 'internal-error',
};

const ROTATE_ERRORS: Record<RotatePaymentAccountError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'fixture-store-managed': 'fixture-store-managed',
  'store-not-connected': 'store-not-connected',
  'validation-failed': 'validation-failed',
  'payment-rejected': 'payment-rejected',
  'payment-provider-unavailable': 'payment-provider-unavailable',
  'internal-error': 'internal-error',
};

const DISCONNECT_ERRORS: Record<DisconnectPaymentAccountError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'fixture-store-managed': 'fixture-store-managed',
  'internal-error': 'internal-error',
};

export interface MerchantPaymentAccountsRouterDependencies {
  readonly auth: MerchantAuthenticator;
  readonly readPaymentAccount: ReadPaymentAccount;
  readonly connectPaymentAccount: ConnectPaymentAccount;
  readonly refreshPaymentAccount: RefreshPaymentAccount;
  readonly rotatePaymentAccount: RotatePaymentAccount;
  readonly disconnectPaymentAccount: DisconnectPaymentAccount;
  /**
   * Which stores may use their own pey account, so the screen says "demo mode" first (#31).
   * HACKATHON(#31): remove after Hackatón México 2026
   */
  readonly livePayments: LivePaymentsPolicy;
  /** The configured rotation overlap, so the advertised deadline matches the accepted window. */
  readonly webhookSecretOverlapMs?: number;
}

/**
 * Per-store pey credentials (`/alta/pagos`): read, connect, refresh, rotate and disconnect.
 * The merchant's own account is the only one that can be touched; every route resolves the store
 * first, so a foreign store answers `store-not-found` exactly as before the split.
 */
export function merchantPaymentAccountsRouter(deps: MerchantPaymentAccountsRouterDependencies): Router {
  const router = Router();

  const accountDto = (req: Request, storeIdValue: StoreId, store: Store) =>
    paymentAccountToDto(
      store,
      webhookUrlFor(req, storeIdValue),
      deps.livePayments.allowsLive(store.id),
      deps.webhookSecretOverlapMs,
    );

  router.get(route(ENDPOINTS.getPaymentAccount), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const result = await deps.readPaymentAccount.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
    });
    if (!result.ok) return sendError(res, 'store-not-found', 'Unknown store for this merchant');
    res.set('cache-control', 'no-store').json(accountDto(req, storeIdValue, result.value));
  });

  router.patch(route(ENDPOINTS.connectPaymentAccount), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const input = body(ConnectPaymentAccountRequest, req, res);
    if (!input) return;
    const result = await deps.connectPaymentAccount.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      apiKey: input.apiKey,
      webhookSecret: input.webhookSecret,
      apiKeyId: input.apiKeyId ?? null,
      bankAccountId: input.bankAccountId ?? null,
      webhookUrl: webhookUrlFor(req, storeIdValue),
    });
    if (!result.ok) {
      return sendError(res, CONNECT_ERRORS[result.error], 'Could not connect the payment account');
    }
    res.set('cache-control', 'no-store').json(accountDto(req, storeIdValue, result.value));
  });

  router.post(route(ENDPOINTS.refreshPaymentAccount), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const result = await deps.refreshPaymentAccount.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
    });
    if (!result.ok) {
      return sendError(res, REFRESH_ERRORS[result.error], 'Could not refresh the payment account');
    }
    res.set('cache-control', 'no-store').json(accountDto(req, storeIdValue, result.value));
  });

  router.post(route(ENDPOINTS.rotatePaymentAccount), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const input = body(RotatePaymentAccountRequest, req, res);
    if (!input) return;
    const result = await deps.rotatePaymentAccount.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      apiKey: input.apiKey,
      webhookSecret: input.webhookSecret,
      apiKeyId: input.apiKeyId ?? null,
      bankAccountId: input.bankAccountId ?? null,
    });
    if (!result.ok) {
      return sendError(res, ROTATE_ERRORS[result.error], 'Could not rotate the payment account');
    }
    res.set('cache-control', 'no-store').json(accountDto(req, storeIdValue, result.value));
  });

  router.delete(route(ENDPOINTS.disconnectPaymentAccount), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const result = await deps.disconnectPaymentAccount.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
    });
    if (!result.ok) {
      return sendError(res, DISCONNECT_ERRORS[result.error], 'Could not disconnect the payment account');
    }
    res.set('cache-control', 'no-store').json(accountDto(req, storeIdValue, result.value));
  });

  return router;
}
