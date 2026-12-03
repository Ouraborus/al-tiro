import {
  ConfirmProductTaxRequest,
  ENDPOINTS,
  ListMerchantProductsQuery,
  type ErrorCode,
} from '@al-tiro/contracts';
import { productId as toProductId } from '@al-tiro/domain';
import { Router } from 'express';
import type { MerchantAuthenticator } from '../../../application/ports/merchant-authenticator.js';
import type {
  ConfirmProductTax,
  ConfirmProductTaxError,
  ListMerchantProducts,
} from '../../../application/use-cases/catalog/merchant-products.js';
import { merchantProductToDto } from '../dto-mappers.js';
import { body, merchantIdentity, query, route, sendError, storeParam } from '../http-support.js';

const PRODUCT_TAX_ERRORS: Record<ConfirmProductTaxError, { code: ErrorCode; message: string }> = {
  'store-not-found': { code: 'store-not-found', message: 'Unknown store for this merchant' },
  'product-not-found': { code: 'product-not-found', message: 'Unknown product for this store' },
  'invalid-product-key': {
    code: 'validation-failed',
    message: 'productKey: an 8-digit c_ClaveProdServ key',
  },
  'invalid-unit-key': {
    code: 'validation-failed',
    message: 'unitKey: one of the supported c_ClaveUnidad keys',
  },
  'invalid-iva': { code: 'validation-failed', message: 'iva: rate-16, rate-0, exempt or none' },
};

export interface MerchantCatalogRouterDependencies {
  readonly auth: MerchantAuthenticator;
  /** The store's products with their tax data, and the merchant's confirmation of it (#135). */
  readonly listMerchantProducts: ListMerchantProducts;
  readonly confirmProductTax: ConfirmProductTax;
}

/** Product list and tax confirmation of one owned store (CFDI prerequisites, #135). */
export function merchantCatalogRouter(deps: MerchantCatalogRouterDependencies): Router {
  const router = Router();

  router.get(route(ENDPOINTS.listMerchantProducts), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const input = query(ListMerchantProductsQuery, req, res);
    if (!input) return;
    const result = await deps.listMerchantProducts.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      missingTaxOnly: input.missingTax === 'true',
    });
    if (!result.ok) return sendError(res, 'store-not-found', 'Unknown store for this merchant');
    res.set('cache-control', 'no-store').json({
      products: result.value.products.map(merchantProductToDto),
      missingTax: result.value.missingTax,
    });
  });

  router.put(route(ENDPOINTS.confirmProductTax), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    let productIdValue;
    try {
      productIdValue = toProductId(String(req.params['productId']));
    } catch {
      return sendError(res, 'product-not-found', 'Unknown product for this store');
    }
    const input = body(ConfirmProductTaxRequest, req, res);
    if (!input) return;
    const result = await deps.confirmProductTax.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      productId: productIdValue,
      ...input,
    });
    if (!result.ok) {
      const { code, message } = PRODUCT_TAX_ERRORS[result.error];
      return sendError(res, code, message);
    }
    res.set('cache-control', 'no-store').json(merchantProductToDto(result.value));
  });

  return router;
}
