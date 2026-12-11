import type { StoreId } from '@al-tiro/domain';
import type { Router } from 'express';
import { merchantRoutes } from '../../adapters/http/merchant-routes.js';
import { storeRoutes } from '../../adapters/http/store-routes.js';
import {
  FindMerchantProductByBarcode,
  RemoveMerchantProductByBarcode,
  SaveMerchantProductByBarcode,
} from '../../application/use-cases/catalog/manage-products.js';
import {
  ConfirmProductTax,
  ListMerchantProducts,
} from '../../application/use-cases/catalog/merchant-products.js';
import { ConfigureInvoicing } from '../../application/use-cases/merchant/configure-invoicing.js';
import { ConnectPaymentAccount } from '../../application/use-cases/merchant/connect-payment-account.js';
import { DisconnectPaymentAccount } from '../../application/use-cases/merchant/disconnect-payment-account.js';
import { ListMerchantStores } from '../../application/use-cases/merchant/list-merchant-stores.js';
import { ArchiveStore, RenameStore } from '../../application/use-cases/merchant/manage-store.js';
import { ReadInvoicingSetup } from '../../application/use-cases/merchant/read-invoicing-setup.js';
import { ReadPaymentAccount } from '../../application/use-cases/merchant/read-payment-account.js';
import { RefreshPaymentAccount } from '../../application/use-cases/merchant/refresh-payment-account.js';
import { RegisterInvoicingCertificate } from '../../application/use-cases/merchant/register-invoicing-certificate.js';
import { RegisterStore } from '../../application/use-cases/merchant/register-store.js';
import { RotatePaymentAccount } from '../../application/use-cases/merchant/rotate-payment-account.js';
import { SignInMerchant } from '../../application/use-cases/merchant/sign-in-merchant.js';
import { SignInMerchantWithGoogle } from '../../application/use-cases/merchant/sign-in-merchant-with-google.js';
import { SignOutMerchant } from '../../application/use-cases/merchant/sign-out-merchant.js';
import { SignUpMerchant } from '../../application/use-cases/merchant/sign-up-merchant.js';
import { AssignReviewerStores } from '../../application/use-cases/merchant/staff/assign-reviewer-stores.js';
import { CreateReviewer } from '../../application/use-cases/merchant/staff/create-reviewer.js';
import { ListStaff } from '../../application/use-cases/merchant/staff/list-staff.js';
import { RemoveReviewer } from '../../application/use-cases/merchant/staff/remove-reviewer.js';
import { ListStoreDirectory } from '../../application/use-cases/shopping/list-store-directory.js';
import { GetMerchantMetrics } from '../../application/use-cases/metrics/get-merchant-metrics.js';
import type { AppConfig } from '../config.js';
import type { Auth } from './auth.js';
import type { Invoicing } from './invoicing.js';
import type { Payments } from './payments.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';

export interface MerchantRouterDeps {
  readonly config: AppConfig;
  readonly runtime: Runtime;
  readonly persistence: Persistence;
  readonly payments: Payments;
  readonly auth: Auth;
  readonly invoicing: Invoicing;
  /**
   * Catalog templates `/alta` may copy into a new store (#296): the seeded `demo` fixture in
   * `APP_ENV=debug`, empty in production. Never a merchant's store.
   */
  readonly catalogTemplateStoreIds: readonly StoreId[];
}

/**
 * The catalog and tax use cases, grouped so `merchantRouter` stays within the lint line budget.
 * They only read the shared stores/catalog repositories and the injected clock.
 */
function catalogUseCases(repos: Persistence['repositories'], clock: Runtime['clock']) {
  return {
    listMerchantProducts: new ListMerchantProducts({ stores: repos.stores, catalog: repos.catalog }),
    confirmProductTax: new ConfirmProductTax({ stores: repos.stores, catalog: repos.catalog, clock }),
    findMerchantProductByBarcode: new FindMerchantProductByBarcode({
      stores: repos.stores,
      catalog: repos.catalog,
    }),
    saveMerchantProductByBarcode: new SaveMerchantProductByBarcode({
      stores: repos.stores,
      catalog: repos.catalog,
    }),
    removeMerchantProductByBarcode: new RemoveMerchantProductByBarcode({
      stores: repos.stores,
      catalog: repos.catalog,
      clock,
    }),
  };
}

/**
 * The merchant API: sign-up/sign-in (password and Google), store registration and the
 * payment-account, catalog, metrics and invoicing resources. Paths, status codes and error
 * mappings stay in `adapters/http/merchant/**`; this module only decides which use cases each
 * route gets.
 */
export function merchantRouter({
  config,
  runtime,
  persistence,
  payments,
  auth,
  invoicing,
  catalogTemplateStoreIds,
}: MerchantRouterDeps): Router {
  const { clock } = runtime;
  const repos = persistence.repositories;
  const { secrets, livePayments, paymentAccountVerifier, simulatedPaymentAccountVerifier } = payments;
  return merchantRoutes({
    auth: auth.merchantAuth,
    signUp: new SignUpMerchant({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      passwords: auth.passwords,
      tokens: auth.merchantTokens,
      clock,
      ids: runtime.ids,
    }),
    signIn: new SignInMerchant({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      passwords: auth.passwords,
      tokens: auth.merchantTokens,
      clock,
    }),
    signInWithGoogle: new SignInMerchantWithGoogle({
      verifier: auth.googleIdentityVerifier,
      identities: repos.merchantIdentities,
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      tokens: auth.merchantTokens,
      clock,
      ids: runtime.ids,
    }),
    // Revokes the presented session by its digest on sign-out (#116); the route clears the
    // browser cookie. Idempotent, so a lost cookie still signs out cleanly.
    signOut: new SignOutMerchant({ sessions: repos.merchantSessions, tokens: auth.merchantTokens }),
    clock,
    throttle: auth.throttle,
    readPaymentAccount: new ReadPaymentAccount({ stores: repos.stores }),
    readInvoicingSetup: new ReadInvoicingSetup({ stores: repos.stores }),
    ...catalogUseCases(repos, clock),
    listMerchantStores: new ListMerchantStores({ stores: repos.stores, catalogTemplateStoreIds }),
    renameStore: new RenameStore({ stores: repos.stores }),
    archiveStore: new ArchiveStore({ stores: repos.stores, secrets, clock, logger: runtime.logger }),
    listStaff: new ListStaff({
      merchants: repos.merchants,
      reviewerAssignments: repos.reviewerAssignments,
      stores: repos.stores,
      auditChecks: repos.auditChecks,
      clock,
    }),
    createReviewer: new CreateReviewer({
      merchants: repos.merchants,
      reviewerAssignments: repos.reviewerAssignments,
      stores: repos.stores,
      passwords: auth.passwords,
      ids: runtime.ids,
      clock,
      logger: runtime.logger,
    }),
    assignReviewerStores: new AssignReviewerStores({
      merchants: repos.merchants,
      reviewerAssignments: repos.reviewerAssignments,
      stores: repos.stores,
      auditChecks: repos.auditChecks,
      clock,
      logger: runtime.logger,
    }),
    removeReviewer: new RemoveReviewer({
      merchants: repos.merchants,
      reviewerAssignments: repos.reviewerAssignments,
      merchantSessions: repos.merchantSessions,
      clock,
      logger: runtime.logger,
    }),
    connectPaymentAccount: new ConnectPaymentAccount({
      stores: repos.stores,
      secrets,
      verifier: paymentAccountVerifier,
      clock,
      livePayments,
      simulatedVerifier: simulatedPaymentAccountVerifier,
      logger: runtime.logger,
      // Production never boots without the encrypted store (config guard); this makes the
      // use case refuse too if a future composition ever miswires it (#177).
      requireDurableSecrets: config.adapters === 'production',
    }),
    refreshPaymentAccount: new RefreshPaymentAccount({
      stores: repos.stores,
      secrets,
      verifier: paymentAccountVerifier,
      clock,
      livePayments,
      logger: runtime.logger,
    }),
    rotatePaymentAccount: new RotatePaymentAccount({
      stores: repos.stores,
      secrets,
      verifier: paymentAccountVerifier,
      clock,
      livePayments,
      simulatedVerifier: simulatedPaymentAccountVerifier,
      logger: runtime.logger,
      overlapMs: config.webhookSecretOverlapMs,
    }),
    disconnectPaymentAccount: new DisconnectPaymentAccount({
      stores: repos.stores,
      secrets,
      logger: runtime.logger,
    }),
    getMerchantMetrics: new GetMerchantMetrics({
      stores: repos.stores,
      metrics: repos.metrics,
    }),
    configureInvoicing: new ConfigureInvoicing({
      stores: repos.stores,
      globalInvoices: repos.globalInvoices,
      clock,
    }),
    registerInvoicingCertificate: new RegisterInvoicingCertificate({
      stores: repos.stores,
      invoicing: invoicing.gateway,
      clock,
      logger: runtime.logger,
    }),
    invoicingAvailable: invoicing.gateway !== null,
    webhookSecretOverlapMs: config.webhookSecretOverlapMs,
    livePayments,
  });
}

/** Store registration (merchant session) and the public buyer directory (#341). */
export function storeRouter({
  runtime,
  persistence,
  payments,
  auth,
  catalogTemplateStoreIds,
}: Pick<
  MerchantRouterDeps,
  'runtime' | 'persistence' | 'payments' | 'auth' | 'catalogTemplateStoreIds'
>): Router {
  return storeRoutes({
    merchantAuth: auth.merchantAuth,
    livePayments: payments.livePayments,
    listStoreDirectory: new ListStoreDirectory({ stores: persistence.repositories.stores }),
    registerStore: new RegisterStore({
      stores: persistence.repositories.stores,
      catalog: persistence.repositories.catalog,
      clock: runtime.clock,
      ids: runtime.ids,
      catalogTemplateStoreIds,
    }),
  });
}
