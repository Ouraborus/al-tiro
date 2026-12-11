import { Router } from 'express';
import type { Clock } from '../../application/ports/clock.js';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { AuthThrottle } from '../../application/services/auth-throttle.js';
import type { LivePaymentsPolicy } from '../../application/ports/live-payments-policy.js';
import type { ConnectPaymentAccount } from '../../application/use-cases/merchant/connect-payment-account.js';
import type { DisconnectPaymentAccount } from '../../application/use-cases/merchant/disconnect-payment-account.js';
import type { ReadPaymentAccount } from '../../application/use-cases/merchant/read-payment-account.js';
import type { RefreshPaymentAccount } from '../../application/use-cases/merchant/refresh-payment-account.js';
import type { RotatePaymentAccount } from '../../application/use-cases/merchant/rotate-payment-account.js';
import type { ConfigureInvoicing } from '../../application/use-cases/merchant/configure-invoicing.js';
import type { ReadInvoicingSetup } from '../../application/use-cases/merchant/read-invoicing-setup.js';
import type { RegisterInvoicingCertificate } from '../../application/use-cases/merchant/register-invoicing-certificate.js';
import type { GetMerchantMetrics } from '../../application/use-cases/metrics/get-merchant-metrics.js';
import type {
  FindMerchantProductByBarcode,
  RemoveMerchantProductByBarcode,
  SaveMerchantProductByBarcode,
} from '../../application/use-cases/catalog/manage-products.js';
import type {
  ConfirmProductTax,
  ListMerchantProducts,
} from '../../application/use-cases/catalog/merchant-products.js';
import type { ListMerchantStores } from '../../application/use-cases/merchant/list-merchant-stores.js';
import type { ArchiveStore, RenameStore } from '../../application/use-cases/merchant/manage-store.js';
import type { SignInMerchant } from '../../application/use-cases/merchant/sign-in-merchant.js';
import type { SignInMerchantWithGoogle } from '../../application/use-cases/merchant/sign-in-merchant-with-google.js';
import type { SignOutMerchant } from '../../application/use-cases/merchant/sign-out-merchant.js';
import type { SignUpMerchant } from '../../application/use-cases/merchant/sign-up-merchant.js';
import type { ListStaff } from '../../application/use-cases/merchant/staff/list-staff.js';
import type { CreateReviewer } from '../../application/use-cases/merchant/staff/create-reviewer.js';
import type { AssignReviewerStores } from '../../application/use-cases/merchant/staff/assign-reviewer-stores.js';
import type { RemoveReviewer } from '../../application/use-cases/merchant/staff/remove-reviewer.js';
import { merchantAuthRouter } from './merchant/auth.js';
import { merchantCatalogRouter } from './merchant/catalog.js';
import { merchantInvoicingRouter } from './merchant/invoicing.js';
import { merchantMetricsRouter } from './merchant/metrics.js';
import { merchantPaymentAccountsRouter } from './merchant/payment-accounts.js';
import { merchantStoresRouter } from './merchant/stores.js';
import { merchantStaffRouter } from './merchant/staff.js';

export interface MerchantRoutesDependencies {
  readonly auth: MerchantAuthenticator;
  readonly signUp: SignUpMerchant;
  readonly signIn: SignInMerchant;
  /** Google ID-token sign-in: create, link or sign in a merchant (#117, ADR-0012). */
  readonly signInWithGoogle: SignInMerchantWithGoogle;
  readonly signOut: SignOutMerchant;
  /** Computes the session cookie's `Max-Age` from the clock that issued `expiresAt`. */
  readonly clock: Clock;
  /** Rate limiting for the anonymous credential routes (#110). */
  readonly throttle: AuthThrottle;
  readonly listMerchantStores: ListMerchantStores;
  /** The owner renames or archives a store (#385). */
  readonly renameStore: RenameStore;
  readonly archiveStore: ArchiveStore;
  /** The seller's review staff (#336). */
  readonly listStaff: ListStaff;
  readonly createReviewer: CreateReviewer;
  readonly assignReviewerStores: AssignReviewerStores;
  readonly removeReviewer: RemoveReviewer;
  readonly readPaymentAccount: ReadPaymentAccount;
  readonly readInvoicingSetup: ReadInvoicingSetup;
  /** The store's products with their tax data, and the merchant's confirmation of it (#135). */
  readonly listMerchantProducts: ListMerchantProducts;
  readonly confirmProductTax: ConfirmProductTax;
  /** Load or reprice a product by its barcode (#333). */
  readonly findMerchantProductByBarcode: FindMerchantProductByBarcode;
  readonly saveMerchantProductByBarcode: SaveMerchantProductByBarcode;
  /** Soft-delete a product by barcode; loading it again reactivates it (#386). */
  readonly removeMerchantProductByBarcode: RemoveMerchantProductByBarcode;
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
  /**
   * Which stores may use their own pey account, so the screens say "demo mode" first (#31).
   * HACKATHON(#31): remove after Hackatón México 2026
   */
  readonly livePayments: LivePaymentsPolicy;
  /** The configured rotation overlap, so the advertised deadline matches the accepted window. */
  readonly webhookSecretOverlapMs?: number;
}

/**
 * Merchant API composer (#184): mounts one router per resource area. Paths, status codes and
 * error mappings live with their resource, so a change to one area is a small diff in one file.
 * Merchant account and payment-account routes (`/alta` onboarding) are authenticated with the
 * opaque merchant bearer session, unrelated to the staff token.
 */
export function merchantRoutes(deps: MerchantRoutesDependencies): Router {
  const router = Router();

  router.use(
    merchantAuthRouter({
      auth: deps.auth,
      signUp: deps.signUp,
      signIn: deps.signIn,
      signInWithGoogle: deps.signInWithGoogle,
      signOut: deps.signOut,
      clock: deps.clock,
      throttle: deps.throttle,
    }),
  );
  router.use(
    merchantStoresRouter({
      auth: deps.auth,
      listMerchantStores: deps.listMerchantStores,
      livePayments: deps.livePayments,
      renameStore: deps.renameStore,
      archiveStore: deps.archiveStore,
    }),
  );
  router.use(
    merchantStaffRouter({
      auth: deps.auth,
      listStaff: deps.listStaff,
      createReviewer: deps.createReviewer,
      assignReviewerStores: deps.assignReviewerStores,
      removeReviewer: deps.removeReviewer,
      throttle: deps.throttle,
    }),
  );
  router.use(
    merchantPaymentAccountsRouter({
      auth: deps.auth,
      readPaymentAccount: deps.readPaymentAccount,
      connectPaymentAccount: deps.connectPaymentAccount,
      refreshPaymentAccount: deps.refreshPaymentAccount,
      rotatePaymentAccount: deps.rotatePaymentAccount,
      disconnectPaymentAccount: deps.disconnectPaymentAccount,
      livePayments: deps.livePayments,
      ...(deps.webhookSecretOverlapMs === undefined
        ? {}
        : { webhookSecretOverlapMs: deps.webhookSecretOverlapMs }),
    }),
  );
  router.use(merchantMetricsRouter({ auth: deps.auth, getMerchantMetrics: deps.getMerchantMetrics }));
  router.use(
    merchantCatalogRouter({
      auth: deps.auth,
      listMerchantProducts: deps.listMerchantProducts,
      confirmProductTax: deps.confirmProductTax,
      findMerchantProductByBarcode: deps.findMerchantProductByBarcode,
      saveMerchantProductByBarcode: deps.saveMerchantProductByBarcode,
      removeMerchantProductByBarcode: deps.removeMerchantProductByBarcode,
    }),
  );
  router.use(
    merchantInvoicingRouter({
      auth: deps.auth,
      readInvoicingSetup: deps.readInvoicingSetup,
      configureInvoicing: deps.configureInvoicing,
      registerInvoicingCertificate: deps.registerInvoicingCertificate,
      invoicingAvailable: deps.invoicingAvailable,
      clock: deps.clock,
    }),
  );

  return router;
}
