import {
  ConfigureInvoicingRequest,
  ConfirmProductTaxRequest,
  ConnectPaymentAccountRequest,
  ENDPOINTS,
  GoogleSignInRequest,
  ListMerchantProductsQuery,
  MerchantMetricsQuery,
  MerchantSignInRequest,
  MerchantSignUpRequest,
  RegisterInvoicingCertificateRequest,
  RotatePaymentAccountRequest,
  type ErrorCode,
  type MerchantSignedOutResponse,
} from '@al-tiro/contracts';
import { productId as toProductId, storeId as toStoreId } from '@al-tiro/domain';
import { Router, type Request, type Response } from 'express';
import type { Clock } from '../../application/ports/clock.js';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { AuthThrottle } from '../../application/services/auth-throttle.js';
import type { OpenedMerchantSession } from '../../application/services/merchant-session.js';
import type {
  ConnectPaymentAccount,
  ConnectPaymentAccountError,
} from '../../application/use-cases/merchant/connect-payment-account.js';
import type {
  DisconnectPaymentAccount,
  DisconnectPaymentAccountError,
} from '../../application/use-cases/merchant/disconnect-payment-account.js';
import type {
  GetMerchantMetrics,
  GetMerchantMetricsError,
} from '../../application/use-cases/metrics/get-merchant-metrics.js';
import type { ListMerchantStores } from '../../application/use-cases/merchant/list-merchant-stores.js';
import type { ReadInvoicingSetup } from '../../application/use-cases/merchant/read-invoicing-setup.js';
import type { ReadPaymentAccount } from '../../application/use-cases/merchant/read-payment-account.js';
import type {
  RefreshPaymentAccount,
  RefreshPaymentAccountError,
} from '../../application/use-cases/merchant/refresh-payment-account.js';
import type {
  RotatePaymentAccount,
  RotatePaymentAccountError,
} from '../../application/use-cases/merchant/rotate-payment-account.js';
import type {
  SignInMerchant,
  SignInMerchantError,
} from '../../application/use-cases/merchant/sign-in-merchant.js';
import type { SignOutMerchant } from '../../application/use-cases/merchant/sign-out-merchant.js';
import type {
  SignInMerchantWithGoogle,
  SignInMerchantWithGoogleError,
} from '../../application/use-cases/merchant/sign-in-merchant-with-google.js';
import type {
  SignUpMerchant,
  SignUpMerchantError,
} from '../../application/use-cases/merchant/sign-up-merchant.js';
import type {
  ConfigureInvoicing,
  ConfigureInvoicingError,
} from '../../application/use-cases/merchant/configure-invoicing.js';
import type {
  ConfirmProductTax,
  ConfirmProductTaxError,
  ListMerchantProducts,
} from '../../application/use-cases/catalog/merchant-products.js';
import type {
  RegisterInvoicingCertificate,
  RegisterInvoicingCertificateError,
} from '../../application/use-cases/merchant/register-invoicing-certificate.js';
import {
  invoicingSetupToDto,
  merchantProductToDto,
  merchantStoreToDto,
  merchantToDto,
  metricsToDto,
  paymentAccountToDto,
} from './dto-mappers.js';
import {
  body,
  clearMerchantSessionCookie,
  enforceMerchantCsrf,
  merchantCredential,
  merchantIdentity,
  query,
  route,
  sendError,
  sendRateLimited,
  setMerchantSessionCookie,
  storeParam,
  webhookUrlFor,
} from './http-support.js';

const SIGN_UP_ERRORS: Record<SignUpMerchantError, ErrorCode> = {
  'validation-failed': 'validation-failed',
  'email-taken': 'email-taken',
};

const SIGN_IN_ERRORS: Record<SignInMerchantError, ErrorCode> = {
  'invalid-credentials': 'invalid-credentials',
};

const GOOGLE_SIGN_IN_ERRORS: Record<SignInMerchantWithGoogleError, ErrorCode> = {
  'invalid-credentials': 'invalid-credentials',
  'identity-provider-unavailable': 'identity-provider-unavailable',
  'account-requires-password': 'account-requires-password',
  'internal-error': 'internal-error',
};

/** Developer-facing messages: the PWA shows its own copy per error code. */
const GOOGLE_SIGN_IN_MESSAGES: Record<SignInMerchantWithGoogleError, string> = {
  'invalid-credentials': 'Invalid Google credential',
  'identity-provider-unavailable': 'Could not verify the Google identity right now',
  'account-requires-password':
    'The verified Google email belongs to a password account; sign in with the password first (#111)',
  'internal-error': 'Could not complete the Google sign-in',
};

const CONNECT_ERRORS: Record<ConnectPaymentAccountError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'validation-failed': 'validation-failed',
  'payment-rejected': 'payment-rejected',
  'payment-provider-unavailable': 'payment-provider-unavailable',
  'internal-error': 'internal-error',
};

const REFRESH_ERRORS: Record<RefreshPaymentAccountError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'store-not-connected': 'store-not-connected',
  'payment-provider-unavailable': 'payment-provider-unavailable',
  'internal-error': 'internal-error',
};

const ROTATE_ERRORS: Record<RotatePaymentAccountError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'store-not-connected': 'store-not-connected',
  'validation-failed': 'validation-failed',
  'payment-rejected': 'payment-rejected',
  'payment-provider-unavailable': 'payment-provider-unavailable',
  'internal-error': 'internal-error',
};

const METRICS_ERRORS: Record<GetMerchantMetricsError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'validation-failed': 'validation-failed',
};

const DISCONNECT_ERRORS: Record<DisconnectPaymentAccountError, ErrorCode> = {
  'store-not-found': 'store-not-found',
  'internal-error': 'internal-error',
};

/** Every profile error is a validation problem the console shows next to its field. */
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

const PRODUCT_TAX_ERRORS: Record<ConfirmProductTaxError, { code: ErrorCode; message: string }> = {
  'store-not-found': { code: 'store-not-found', message: 'Unknown store for this merchant' },
  'product-not-found': { code: 'product-not-found', message: 'Unknown product for this store' },
  'invalid-product-key': { code: 'validation-failed', message: 'productKey: an 8-digit c_ClaveProdServ key' },
  'invalid-unit-key': {
    code: 'validation-failed',
    message: 'unitKey: one of the supported c_ClaveUnidad keys',
  },
  'invalid-iva': { code: 'validation-failed', message: 'iva: rate-16, rate-0, exempt or none' },
};

export interface MerchantRoutesDependencies {
  readonly auth: MerchantAuthenticator;
  readonly signUp: SignUpMerchant;
  readonly signIn: SignInMerchant;
  /** Google ID-token sign-in: create, link or sign in a merchant (#117, ADR-0012). */
  readonly signInWithGoogle: SignInMerchantWithGoogle;
  readonly signOut: SignOutMerchant;
  /** Computes the session cookie's `Max-Age` from the clock that issued `expiresAt`. */
  readonly clock: Clock;
  /** Rate limiting for the two anonymous credential routes (#110). */
  readonly throttle: AuthThrottle;
  readonly listMerchantStores: ListMerchantStores;
  readonly readPaymentAccount: ReadPaymentAccount;
  readonly readInvoicingSetup: ReadInvoicingSetup;
  /** The store's products with their tax data, and the merchant's confirmation of it (#135). */
  readonly listMerchantProducts: ListMerchantProducts;
  readonly confirmProductTax: ConfirmProductTax;
  readonly connectPaymentAccount: ConnectPaymentAccount;
  readonly refreshPaymentAccount: RefreshPaymentAccount;
  readonly rotatePaymentAccount: RotatePaymentAccount;
  readonly disconnectPaymentAccount: DisconnectPaymentAccount;
  readonly getMerchantMetrics: GetMerchantMetrics;
  /** CFDI setup (#122): issuer profile and who invoices. */
  readonly configureInvoicing: ConfigureInvoicing;
  /** Hands the merchant's CSD to the PAC; `invoicing-unavailable` when none is configured. */
  readonly registerInvoicingCertificate: RegisterInvoicingCertificate;
  /** Whether this deployment has a PAC (`INVOICING_PROVIDER` other than `off`). */
  readonly invoicingAvailable: boolean;
  /** The configured rotation overlap, so the advertised deadline matches the accepted window. */
  readonly webhookSecretOverlapMs?: number;
}

/**
 * Merchant account and payment-account routes (`/alta` onboarding). Authenticated with the
 * opaque merchant bearer session, which is unrelated to the staff token.
 */
export function merchantRoutes(deps: MerchantRoutesDependencies): Router {
  const router = Router();

  /**
   * The session response of sign-up/sign-in: both transports are delivered at once. The JSON
   * token keeps API clients, the MCP server and the bearer integration tests working; the
   * HttpOnly cookie is how the browser holds the very same session (ADR-0011).
   */
  const openSession = (req: Request, res: Response, session: OpenedMerchantSession): void => {
    setMerchantSessionCookie(req, res, session.token, session.expiresAt, deps.clock.now());
    res.set('cache-control', 'no-store').json({
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      merchant: merchantToDto(session.merchant),
    });
  };

  router.post(route(ENDPOINTS.merchantSignUp), async (req, res) => {
    const input = body(MerchantSignUpRequest, req, res);
    if (!input) return;
    // Sign-up has no credential to reject, so every accepted request counts before the use case:
    // the endpoint creates accounts and spends scrypt CPU, so it is the one worth limiting first.
    const decision = await deps.throttle.checkMerchantSignUp(req.ip ?? null);
    if (!decision.allowed) return sendRateLimited(res, decision.retryAfterSeconds);
    await deps.throttle.countMerchantSignUpAttempt(req.ip ?? null);
    const result = await deps.signUp.execute(input);
    if (!result.ok) return sendError(res, SIGN_UP_ERRORS[result.error], 'Could not create the account');
    openSession(req, res, result.value);
  });

  router.post(route(ENDPOINTS.merchantSignIn), async (req, res) => {
    const input = body(MerchantSignInRequest, req, res);
    if (!input) return;
    const decision = await deps.throttle.checkMerchantSignIn(input.email, req.ip ?? null);
    if (!decision.allowed) return sendRateLimited(res, decision.retryAfterSeconds);
    const result = await deps.signIn.execute(input);
    if (!result.ok) {
      await deps.throttle.registerMerchantSignInFailure(input.email, req.ip ?? null);
      // The generic 401 for a wrong password and an unknown email (ADR-0008): no enumeration.
      return sendError(res, SIGN_IN_ERRORS[result.error], 'Wrong email or password');
    }
    // The password was proved: the email identity starts fresh, while the IP keeps its count.
    await deps.throttle.clearMerchantSignIn(input.email);
    openSession(req, res, result.value);
  });

  router.post(route(ENDPOINTS.merchantGoogleSignIn), async (req, res) => {
    const input = body(GoogleSignInRequest, req, res);
    if (!input) return;
    // Anonymous and credential-only: a dedicated per-IP bucket keeps a token-guessing client from
    // making the JWKS path a load amplifier (#117). Success is not cleared: there is no identity
    // bucket to forget, and a valid token has already proved nothing to protect.
    const decision = await deps.throttle.checkGoogleSignIn(req.ip ?? null);
    if (!decision.allowed) return sendRateLimited(res, decision.retryAfterSeconds);
    const result = await deps.signInWithGoogle.execute(input);
    if (!result.ok) {
      await deps.throttle.registerGoogleSignInFailure(req.ip ?? null);
      return sendError(res, GOOGLE_SIGN_IN_ERRORS[result.error], GOOGLE_SIGN_IN_MESSAGES[result.error]);
    }
    openSession(req, res, result.value);
  });

  router.post(route(ENDPOINTS.merchantSignOut), async (req, res) => {
    const credential = merchantCredential(req);
    // A cross-site request must not be able to end the session; a request with no credential at
    // all has nothing to forge and is answered like a second sign-out.
    if (credential && !enforceMerchantCsrf(req, res, credential.source)) return;
    await deps.signOut.execute(credential?.token ?? null);
    // Always clear the cookie, even when the credential was absent or already invalid: the answer
    // never reveals whether a session existed (ADR-0011).
    clearMerchantSessionCookie(req, res);
    const body: MerchantSignedOutResponse = { signedOut: true };
    res.set('cache-control', 'no-store').json(body);
  });

  router.get(route(ENDPOINTS.merchantMe), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    res.set('cache-control', 'no-store').json(merchantToDto(merchant));
  });

  router.get(route(ENDPOINTS.merchantStores), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    const stores = await deps.listMerchantStores.execute({ merchantId: merchant.id });
    res.set('cache-control', 'no-store').json({ stores: stores.map(merchantStoreToDto) });
  });

  router.get(route(ENDPOINTS.getPaymentAccount), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const result = await deps.readPaymentAccount.execute({
      merchantId: merchant.id,
      storeId: storeIdValue,
    });
    if (!result.ok) return sendError(res, 'store-not-found', 'Unknown store for this merchant');
    res
      .set('cache-control', 'no-store')
      .json(paymentAccountToDto(result.value, webhookUrlFor(req, storeIdValue), deps.webhookSecretOverlapMs));
  });

  router.patch(route(ENDPOINTS.connectPaymentAccount), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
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
    res
      .set('cache-control', 'no-store')
      .json(paymentAccountToDto(result.value, webhookUrlFor(req, storeIdValue), deps.webhookSecretOverlapMs));
  });

  router.post(route(ENDPOINTS.refreshPaymentAccount), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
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
    res
      .set('cache-control', 'no-store')
      .json(paymentAccountToDto(result.value, webhookUrlFor(req, storeIdValue), deps.webhookSecretOverlapMs));
  });

  router.post(route(ENDPOINTS.rotatePaymentAccount), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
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
    res
      .set('cache-control', 'no-store')
      .json(paymentAccountToDto(result.value, webhookUrlFor(req, storeIdValue), deps.webhookSecretOverlapMs));
  });

  router.delete(route(ENDPOINTS.disconnectPaymentAccount), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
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
    res
      .set('cache-control', 'no-store')
      .json(paymentAccountToDto(result.value, webhookUrlFor(req, storeIdValue), deps.webhookSecretOverlapMs));
  });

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

  router.get(route(ENDPOINTS.getInvoicingSetup), async (req, res) => {
    const merchant = await merchantIdentity(req, res, deps.auth);
    if (!merchant) return;
    const storeIdValue = storeParam(req, res);
    if (!storeIdValue) return;
    const result = await deps.readInvoicingSetup.execute({ merchantId: merchant.id, storeId: storeIdValue });
    if (!result.ok) return sendError(res, 'store-not-found', 'Unknown store for this merchant');
    res
      .set('cache-control', 'no-store')
      .json(invoicingSetupToDto(result.value, deps.invoicingAvailable, deps.clock.now()));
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
    res
      .set('cache-control', 'no-store')
      .json(invoicingSetupToDto(result.value, deps.invoicingAvailable, deps.clock.now()));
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
    res
      .set('cache-control', 'no-store')
      .json(invoicingSetupToDto(result.value, deps.invoicingAvailable, deps.clock.now()));
  });

  return router;
}
