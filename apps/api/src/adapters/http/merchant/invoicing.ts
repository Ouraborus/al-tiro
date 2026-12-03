import {
  ConfigureInvoicingRequest,
  ENDPOINTS,
  RegisterInvoicingCertificateRequest,
  type ErrorCode,
} from '@al-tiro/contracts';
import type { Store } from '@al-tiro/domain';
import { Router } from 'express';
import type { Clock } from '../../../application/ports/clock.js';
import type { MerchantAuthenticator } from '../../../application/ports/merchant-authenticator.js';
import type {
  ConfigureInvoicing,
  ConfigureInvoicingError,
} from '../../../application/use-cases/merchant/configure-invoicing.js';
import type { ReadInvoicingSetup } from '../../../application/use-cases/merchant/read-invoicing-setup.js';
import type {
  RegisterInvoicingCertificate,
  RegisterInvoicingCertificateError,
} from '../../../application/use-cases/merchant/register-invoicing-certificate.js';
import { invoicingSetupToDto } from '../dto-mappers.js';
import { body, merchantIdentity, route, sendError, storeParam } from '../http-support.js';

/** Developer-facing messages: the console shows its own copy per field. */
const CONFIGURE_INVOICING_MESSAGES: Record<ConfigureInvoicingError, string> = {
  'store-not-found': 'Unknown store for this merchant',
  'invalid-rfc': 'rfc: not a valid RFC',
  'generic-rfc': 'rfc: a generic RFC cannot issue CFDI',
  'invalid-name': 'name: required, up to 254 characters',
  'invalid-regime': 'regime: a 3-digit c_RegimenFiscal key',
  'invalid-postal-code': 'postalCode: 5 digits',
  'time-zone-locked':
    'timeZone: the store already has global invoice records (any status, even empty periods); its time zone can no longer change (contact support)',
};

const CERTIFICATE_ERRORS: Record<RegisterInvoicingCertificateError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'invoicing-unavailable': 'invoicing-unavailable',
  'invoicing-not-configured': 'invoicing-not-configured',
  'invoicing-issuer-rejected': 'invoicing-issuer-rejected',
  'certificate-invalid': 'certificate-invalid',
  'certificate-rfc-mismatch': 'certificate-rfc-mismatch',
  'certificate-expired': 'certificate-expired',
  'certificate-revoked': 'certificate-revoked',
};

export interface MerchantInvoicingRouterDependencies {
  readonly auth: MerchantAuthenticator;
  readonly readInvoicingSetup: ReadInvoicingSetup;
  /** CFDI setup (#122): issuer profile and who invoices. */
  readonly configureInvoicing: ConfigureInvoicing;
  /** Hands the merchant's CSD to the PAC; `invoicing-unavailable` when none is configured. */
  readonly registerInvoicingCertificate: RegisterInvoicingCertificate;
  /** Whether this deployment has a PAC (`INVOICING_PROVIDER` other than `off`). */
  readonly invoicingAvailable: boolean;
  readonly clock: Clock;
}

/** CFDI setup of one owned store (`/alta/facturacion`): profile, issuer mode and CSD (#122). */
export function merchantInvoicingRouter(deps: MerchantInvoicingRouterDependencies): Router {
  const router = Router();

  const setupDto = (store: Store) => invoicingSetupToDto(store, deps.invoicingAvailable, deps.clock.now());

  router.get(route(ENDPOINTS.getInvoicingSetup), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const result = await deps.readInvoicingSetup.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
    });
    if (!result.ok) return sendError(res, 'store-not-found', 'Unknown store for this merchant');
    res.set('cache-control', 'no-store').json(setupDto(result.value));
  });

  router.patch(route(ENDPOINTS.configureInvoicing), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const input = body(ConfigureInvoicingRequest, req, res);
    if (!input) return;
    const result = await deps.configureInvoicing.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      ...input,
    });
    if (!result.ok) {
      const code: ErrorCode =
        result.error === 'store-not-found'
          ? 'store-not-found'
          : result.error === 'time-zone-locked'
            ? 'invoicing-time-zone-locked'
            : 'validation-failed';
      return sendError(res, code, CONFIGURE_INVOICING_MESSAGES[result.error]);
    }
    res.set('cache-control', 'no-store').json(setupDto(result.value));
  });

  router.post(route(ENDPOINTS.registerInvoicingCertificate), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const input = body(RegisterInvoicingCertificateRequest, req, res);
    if (!input) return;
    const result = await deps.registerInvoicingCertificate.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
      certificate: Buffer.from(input.certificate, 'base64'),
      privateKey: Buffer.from(input.privateKey, 'base64'),
      password: input.password,
    });
    if (!result.ok)
      return sendError(res, CERTIFICATE_ERRORS[result.error], 'Could not register the certificate');
    res.set('cache-control', 'no-store').json(setupDto(result.value));
  });

  return router;
}
