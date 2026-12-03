import { ENDPOINTS, MerchantMetricsQuery, type ErrorCode } from '@al-tiro/contracts';
import { storeId as toStoreId } from '@al-tiro/domain';
import { Router } from 'express';
import type { MerchantAuthenticator } from '../../../application/ports/merchant-authenticator.js';
import type {
  GetMerchantMetrics,
  GetMerchantMetricsError,
} from '../../../application/use-cases/metrics/get-merchant-metrics.js';
import { metricsToDto } from '../dto-mappers.js';
import { merchantIdentity, query, route, sendError } from '../http-support.js';

const METRICS_ERRORS: Record<GetMerchantMetricsError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'validation-failed': 'validation-failed',
};

export interface MerchantMetricsRouterDependencies {
  readonly auth: MerchantAuthenticator;
  readonly getMerchantMetrics: GetMerchantMetrics;
}

/** The sales window of one owned store (`GET /v1/merchant/stores/{storeId}/metrics`). */
export function merchantMetricsRouter(deps: MerchantMetricsRouterDependencies): Router {
  const router = Router();

  router.get(route(ENDPOINTS.getMerchantMetrics), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    const input = query(MerchantMetricsQuery, req, res);
    if (!input) return;
    let storeIdValue;
    try {
      storeIdValue = toStoreId(input.storeId);
    } catch {
      return sendError(res, 'validation-failed', 'storeId is not a valid store id');
    }
    const result = await deps.getMerchantMetrics.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      from: new Date(input.from),
      to: new Date(input.to),
    });
    if (!result.ok) {
      return sendError(
        res,
        METRICS_ERRORS[result.error],
        result.error === 'store-not-found'
          ? 'Unknown store for this merchant'
          : 'from must be before to and the window cannot exceed 366 days',
      );
    }
    res.set('cache-control', 'no-store').json(metricsToDto(result.value));
  });

  return router;
}
