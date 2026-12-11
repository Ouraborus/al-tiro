import {
  ConfirmProductTaxRequest,
  ENDPOINTS,
  ListMerchantProductsQuery,
  SaveProductByBarcodeRequest,
  type ErrorCode,
} from '@al-tiro/contracts';
import { Money, productId as toProductId } from '@al-tiro/domain';
import { Router } from 'express';
import type { MerchantAuthenticator } from '../../../application/ports/merchant-authenticator.js';
import type {
  ConfirmProductTax,
  ConfirmProductTaxError,
  ListMerchantProducts,
} from '../../../application/use-cases/catalog/merchant-products.js';
import type {
  FindMerchantProductByBarcode,
  RemoveMerchantProductByBarcode,
  RemoveMerchantProductByBarcodeError,
  SaveMerchantProductByBarcode,
  SaveMerchantProductByBarcodeError,
} from '../../../application/use-cases/catalog/manage-products.js';
import { merchantProductToDto } from '../dto-mappers.js';
import { body, sellerIdentity, query, route, sendError, storeParam } from '../http-support.js';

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

const SAVE_PRODUCT_ERRORS: Record<SaveMerchantProductByBarcodeError, { code: ErrorCode; message: string }> = {
  'store-not-found': { code: 'store-not-found', message: 'Unknown store for this merchant' },
  'invalid-barcode': {
    code: 'invalid-barcode',
    message: 'barcode: a valid EAN-13, EAN-8 or UPC-A code',
  },
  'empty-name': { code: 'validation-failed', message: 'name: a non-empty product name' },
  'zero-price': { code: 'validation-failed', message: 'priceCentavos: greater than zero' },
  'missing-barcode': { code: 'validation-failed', message: 'barcode: required for a unit product' },
  'invalid-item-code': { code: 'validation-failed', message: 'itemCode: a 5-digit scale code' },
  'internal-error': { code: 'internal-error', message: 'Could not save the product' },
};

const REMOVE_PRODUCT_ERRORS: Record<
  RemoveMerchantProductByBarcodeError,
  { code: ErrorCode; message: string }
> = {
  'store-not-found': { code: 'store-not-found', message: 'Unknown store for this merchant' },
  'invalid-barcode': {
    code: 'invalid-barcode',
    message: 'barcode: a valid EAN-13, EAN-8 or UPC-A code',
  },
  'product-not-found': {
    code: 'product-not-found',
    message: 'The store has no product with this barcode',
  },
};

export interface MerchantCatalogRouterDependencies {
  readonly auth: MerchantAuthenticator;
  /** The store's products with their tax data, and the merchant's confirmation of it (#135). */
  readonly listMerchantProducts: ListMerchantProducts;
  readonly confirmProductTax: ConfirmProductTax;
  /** Load or reprice a product by scanning its barcode (#333). */
  readonly findMerchantProductByBarcode: FindMerchantProductByBarcode;
  readonly saveMerchantProductByBarcode: SaveMerchantProductByBarcode;
  /** Soft-delete a product by barcode; loading it again reactivates it (#386). */
  readonly removeMerchantProductByBarcode: RemoveMerchantProductByBarcode;
}

/** Product list and tax confirmation of one owned store (CFDI prerequisites, #135). */
export function merchantCatalogRouter(deps: MerchantCatalogRouterDependencies): Router {
  const router = Router();

  router.get(route(ENDPOINTS.listMerchantProducts), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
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

  // Registered before the `{productId}/tax` route: `by-barcode` is a literal segment and must
  // not be read as a product id.
  router.get(route(ENDPOINTS.getMerchantProductByBarcode), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const result = await deps.findMerchantProductByBarcode.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      barcode: String(req.params['barcode'] ?? ''),
    });
    if (!result.ok) {
      if (result.error === 'invalid-barcode') {
        return sendError(res, 'invalid-barcode', 'barcode: a valid EAN-13, EAN-8 or UPC-A code');
      }
      return sendError(res, 'store-not-found', 'Unknown store for this merchant');
    }
    if (result.value === null) {
      return sendError(res, 'product-not-found', 'The store has no product with this barcode');
    }
    res.set('cache-control', 'no-store').json(merchantProductToDto(result.value));
  });

  router.put(route(ENDPOINTS.saveMerchantProductByBarcode), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const input = body(SaveProductByBarcodeRequest, req, res);
    if (!input) return;
    const result = await deps.saveMerchantProductByBarcode.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      barcode: String(req.params['barcode'] ?? ''),
      name: input.name,
      price: Money.of(input.priceCentavos),
    });
    if (!result.ok) {
      const { code, message } = SAVE_PRODUCT_ERRORS[result.error];
      return sendError(res, code, message);
    }
    res
      .status(result.value.created ? 201 : 200)
      .set('cache-control', 'no-store')
      .json(merchantProductToDto(result.value.product));
  });

  router.delete(route(ENDPOINTS.removeMerchantProductByBarcode), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const result = await deps.removeMerchantProductByBarcode.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      barcode: String(req.params['barcode'] ?? ''),
    });
    if (!result.ok) {
      const { code, message } = REMOVE_PRODUCT_ERRORS[result.error];
      return sendError(res, code, message);
    }
    res.status(204).set('cache-control', 'no-store').end();
  });

  router.put(route(ENDPOINTS.confirmProductTax), async (req, res) => {
    const merchant = await sellerIdentity(req, res, deps.auth);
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
