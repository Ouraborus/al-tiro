import type {
  AdminOverviewDto,
  AdminStoreDto,
  BuyerPurchaseDetailDto,
  BuyerPurchaseDto,
  CartDto,
  InvoicingSetupDto,
  NeedsReviewPaymentsDto,
  CartLineDto,
  CheckoutDto,
  DiscountDto,
  MerchantDto,
  MerchantProductDto,
  MerchantStaffResponse,
  MerchantStaffReviewerDto,
  MerchantStoreDto,
  PaymentAccountDto,
  ReceiptDto,
  RecentDifferencesDto,
  SessionDto,
  StaffReceiptDto,
  StoreMetricsDto,
  VerificationDto,
} from '@al-tiro/contracts';
import {
  invoicingState,
  invoicingTimeZone,
  previousWebhookSecretExpiresAt,
  type Cart,
  type CartLine,
  type Checkout,
  type Discount,
  type PricedBasket,
  type Merchant,
  type Product,
  type Receipt,
  type Store,
} from '@al-tiro/domain';
import type { StoreProfile } from '../../application/ports/store-directory.js';
import type { MerchantMetrics } from '../../application/use-cases/metrics/get-merchant-metrics.js';
import type { ShopperContext } from '../../application/use-cases/shopping/session-access.js';
import type { RecentDifferences } from '../../application/use-cases/audit/read-recent-differences.js';
import type { NeedsReviewPayments } from '../../application/use-cases/payments/list-needs-review-payments.js';
import type { VerifyReceiptOutput } from '../../application/use-cases/verify-receipt/verify-receipt.js';
import type { PlatformOverview } from '../../application/use-cases/admin/read-platform-overview.js';
import type {
  BuyerPurchaseDetail,
  BuyerPurchaseSummary,
} from '../../application/use-cases/shopping/list-buyer-purchases.js';
import type { ReviewerView } from '../../application/use-cases/merchant/staff/reviewer-view.js';

/** Domain → public DTOs. The only place that knows both shapes. */

export const merchantToDto = (merchant: Merchant): MerchantDto => ({
  id: merchant.id,
  name: merchant.name,
  email: merchant.email,
  role: merchant.role,
  storeId: merchant.storeId,
});

/** One reviewer of the seller's staff list (#336): ids, name and stores, never credentials. */
export const merchantStaffToDto = (reviewer: ReviewerView): MerchantStaffReviewerDto => ({
  id: reviewer.id,
  name: reviewer.name,
  email: reviewer.email,
  stores: reviewer.stores.map(({ id, name }) => ({ id, name })),
  checksInWindow: reviewer.checksInWindow,
  createdAt: reviewer.createdAt.toISOString(),
});

/** `GET /v1/merchant/staff`: the seller's active reviewers, oldest first. */
export const merchantStaffListToDto = (reviewers: readonly ReviewerView[]): MerchantStaffResponse => ({
  reviewers: reviewers.map(merchantStaffToDto),
});

/**
 * The admin's read-only overview (ADR-0020): stores, owners and platform totals. The owner contact
 * arrives already masked from the use case (#300), and real money is kept apart from demonstration
 * money so no published number mixes both.
 */
export const adminOverviewToDto = (overview: PlatformOverview): AdminOverviewDto => ({
  generatedAt: overview.generatedAt.toISOString(),
  from: overview.from.toISOString(),
  to: overview.to.toISOString(),
  totals: {
    stores: overview.stores.length,
    accounts: {
      sellers: overview.accounts.seller,
      buyers: overview.accounts.buyer,
      reviewers: overview.accounts.reviewer,
      admins: overview.accounts.admin,
    },
    real: overview.totals.real,
    demonstration: overview.totals.demonstration,
    simulated: overview.totals.simulated,
  },
  stores: overview.stores.map(
    ({
      store,
      owner,
      salesCentavos,
      transactions,
      simulatedSalesCentavos,
      simulatedTransactions,
      checks,
    }): AdminStoreDto => ({
      id: store.id,
      name: store.name,
      branch: store.branch,
      entryCode: store.entryCode,
      paymentMode: store.paymentMode,
      demoData: store.hasDemoData,
      owner: owner === null ? null : { id: owner.id, name: owner.name, email: owner.email },
      salesCentavos,
      transactions,
      simulatedSalesCentavos,
      simulatedTransactions,
      checks,
      createdAt: store.createdAt.toISOString(),
      archivedAt: store.archive?.at.toISOString() ?? null,
    }),
  ),
});

/**
 * The payment-account state. The credentials never leave the secret store, so this mapper only
 * sees identifiers. `webhookUrl` falls back to the URL derived from the request even before the
 * account exists: `/alta` step 2 shows it so the merchant can configure it in pey first.
 *
 * After a rotation the two instants make the overlap observable (#109): when the current secret
 * was installed and when the retired one stops authenticating. Both are derived from the account
 * (never stored twice); the deadline is
 * `previousWebhookSecretRetiredAt + overlapMs`, the same window the webhook parsers accept and the
 * cleanup job uses.
 */
// HACKATHON(#31): remove after Hackatón México 2026 (the `livePaymentsAllowed` parameter)
export const paymentAccountToDto = (
  store: Store,
  requestWebhookUrl: string,
  livePaymentsAllowed: boolean,
  overlapMs?: number,
): PaymentAccountDto => {
  const account = store.paymentAccount;
  return {
    storeId: store.id,
    connected: account !== null,
    codiStatus: account?.codiStatus ?? null,
    apiKeyId: account?.apiKeyId ?? null,
    bankAccountId: account?.bankAccountId ?? null,
    webhookUrl: account?.webhookUrl ?? requestWebhookUrl,
    paymentMode: store.paymentMode,
    livePaymentsAllowed,
    suspendedAt: account?.suspendedAt?.toISOString() ?? null,
    suspensionReason: account?.suspensionReason ?? null,
    webhookSecretRotatedAt: account?.webhookSecretRotatedAt?.toISOString() ?? null,
    previousWebhookSecretExpiresAt: account
      ? (previousWebhookSecretExpiresAt(account, overlapMs)?.toISOString() ?? null)
      : null,
  };
};

/**
 * One store as `/alta` and `/panel` list it: the payment-account summary is what lets the screen
 * say which step is next. The credentials never leave the secret store, so they cannot leak here.
 * `timeZone` is the store's invoicing zone (#146), the source of truth for the dashboard window
 * and its hourly buckets (#153).
 */
// HACKATHON(#31): remove after Hackatón México 2026 (the `livePaymentsAllowed` parameter)
export const merchantStoreToDto = (store: Store, livePaymentsAllowed: boolean): MerchantStoreDto => ({
  id: store.id,
  name: store.name,
  branch: store.branch,
  entryCode: store.entryCode,
  paymentMode: store.paymentMode,
  timeZone: invoicingTimeZone(store.invoicing),
  connected: store.paymentAccount !== null,
  codiStatus: store.paymentAccount?.codiStatus ?? null,
  suspendedAt: store.paymentAccount?.suspendedAt?.toISOString() ?? null,
  suspensionReason: store.paymentAccount?.suspensionReason ?? null,
  livePaymentsAllowed,
});

export const lineToDto = (line: CartLine): CartLineDto =>
  line.kind === 'unit'
    ? {
        kind: 'unit',
        key: line.key,
        productId: line.productId,
        name: line.name,
        unitPriceCentavos: line.unitPrice.centavos,
        quantity: line.quantity,
        totalCentavos: line.total.centavos,
      }
    : {
        kind: 'weighed',
        key: line.key,
        productId: line.productId,
        name: line.name,
        pricePerKgCentavos: line.pricePerKg.centavos,
        grams: line.grams,
        totalCentavos: line.total.centavos,
      };

/**
 * A discount as it travels to the PWA. The domain's `Money` never crosses the HTTP boundary: only
 * its integer centavos do.
 */
const discountsToDto = (discounts: readonly Discount[]): DiscountDto[] =>
  discounts.map((discount) => ({ code: discount.code, amountCentavos: discount.amount.centavos }));

/**
 * The cart with its real line prices (unchanged for existing clients). `basket` adds the priced
 * view of the same basket (#330): its discounts and what `/pagar` will actually charge.
 */
export const cartToDto = (cart: Cart, basket?: PricedBasket): CartDto => ({
  id: cart.id,
  status: cart.status,
  lines: cart.lines.map(lineToDto),
  itemCount: cart.itemCount,
  totalCentavos: cart.total.centavos,
  discounts: discountsToDto(basket?.discounts ?? []),
  payableCentavos: basket?.total.centavos ?? cart.total.centavos,
});

export const sessionToDto = ({ session, store, cart }: ShopperContext): SessionDto => ({
  sessionId: session.id,
  expiresAt: session.expiresAt.toISOString(),
  store: storeToDto(store),
  cart: cartToDto(cart),
});

export const storeToDto = (store: StoreProfile) => ({
  id: store.id,
  name: store.name,
  paymentMode: store.paymentMode,
});

export const checkoutToDto = (checkout: Checkout, receipt: Receipt | null): CheckoutDto => ({
  id: checkout.id,
  status: checkout.status,
  totalCentavos: checkout.amount.centavos,
  subtotalCentavos: checkout.subtotal.centavos,
  discounts: discountsToDto(checkout.discounts),
  paymentRequest: checkout.paymentRequest && {
    channel: checkout.paymentRequest.channel,
    expiresAt: checkout.paymentRequest.expiresAt.toISOString(),
    link: checkout.paymentRequest.link,
    qrPayload: checkout.paymentRequest.qrPayload,
  },
  receiptId: receipt?.id ?? null,
  failureReason: checkout.failureReason,
  // End to end (#397): the PWA shows the choice and the mark from the server's flag, never from
  // the store's current mode.
  simulated: checkout.simulated,
});

export const receiptToDto = (receipt: Receipt, checkout: Checkout): ReceiptDto => ({
  id: receipt.id,
  storeId: receipt.storeId,
  lines: receipt.lines.map(lineToDto),
  totalCentavos: receipt.total.centavos,
  subtotalCentavos: receipt.subtotal.centavos,
  discounts: discountsToDto(receipt.discounts),
  paidAt: (checkout.payment?.paidAt ?? receipt.issuedAt).toISOString(),
  paymentReference: receipt.paymentReference,
  issuedAt: receipt.issuedAt.toISOString(),
  expiresAt: receipt.expiresAt.toISOString(),
  // The receipt is valid either way; this only says no money moved (#397).
  simulated: receipt.simulated,
});

/**
 * The verdict the staff screen shows (#339). `storeName` comes from the store that issued the
 * receipt, so the person at the door sees which store the pass belongs to; it is `null` for a
 * verdict without purchase details.
 */
export const verificationToDto = (
  verification: VerifyReceiptOutput,
  storeName: string | null,
): VerificationDto => ({
  verdict: verification.verdict,
  receipt: verification.receipt && {
    receiptId: verification.receipt.receiptId,
    storeName: storeName ?? '',
    lines: verification.receipt.lines.map(lineToDto),
    totalCentavos: verification.receipt.total.centavos,
    subtotalCentavos: verification.receipt.subtotal.centavos,
    discounts: discountsToDto(verification.receipt.discounts),
    paidAt: verification.receipt.paidAt.toISOString(),
    paymentReference: verification.receipt.paymentReference,
    verificationCount: verification.receipt.verificationCount,
    firstVerifiedAt: verification.receipt.firstVerifiedAt?.toISOString() ?? null,
    // Staff must see that the pass proves a simulated purchase, not a real charge (#397).
    simulated: verification.receipt.simulated,
  },
  check: verification.check && {
    required: verification.check.check,
    reason: verification.check.reason,
  },
});

/**
 * The staff panel's evidence list (#85). Only the receipt id, the amount, the instant and the
 * outcome travel: no shopper identifier exists in the model, so none can leak here.
 */
export const recentDifferencesToDto = (recent: RecentDifferences): RecentDifferencesDto => ({
  storeId: recent.storeId,
  differences: recent.differences.map((difference) => ({
    receiptId: difference.receiptId,
    totalCentavos: difference.totalCentavos,
    checkedAt: difference.checkedAt.toISOString(),
    outcome: difference.outcome,
  })),
});

/** The basket lines behind one difference, the same shape the verify screen renders (#85). */
export const staffReceiptToDto = (receipt: Receipt): StaffReceiptDto => ({
  receiptId: receipt.id,
  lines: receipt.lines.map(lineToDto),
  totalCentavos: receipt.total.centavos,
  subtotalCentavos: receipt.subtotal.centavos,
  discounts: discountsToDto(receipt.discounts),
  simulated: receipt.simulated,
});

/** The metrics use case works with Dates; the DTO travels as ISO instants, one level deep. */
export const metricsToDto = (metrics: MerchantMetrics): StoreMetricsDto => ({
  storeId: metrics.storeId,
  storeName: metrics.storeName,
  from: metrics.from.toISOString(),
  to: metrics.to.toISOString(),
  timezone: metrics.timezone,
  salesCentavos: metrics.salesCentavos,
  transactions: metrics.transactions,
  simulatedSalesCentavos: metrics.simulatedSalesCentavos,
  simulatedTransactions: metrics.simulatedTransactions,
  averageTicketCentavos: metrics.averageTicketCentavos,
  byHour: metrics.byHour.map((bucket) => ({
    hour: bucket.hour,
    transactions: bucket.transactions,
    salesCentavos: bucket.salesCentavos,
  })),
  checks: {
    total: metrics.checks.total,
    matched: metrics.checks.matched,
    mismatch: metrics.checks.mismatch,
  },
  checkRate: metrics.checkRate,
  demoData: metrics.demoData,
});

/** The store's CFDI setup for the console. Only certificate metadata: never key material. */
export function invoicingSetupToDto(store: Store, available: boolean, now: Date): InvoicingSetupDto {
  const setup = store.invoicing;
  return {
    storeId: store.id,
    available,
    state: invoicingState(setup, now),
    mode: setup?.mode ?? null,
    issuer: setup?.issuer ?? null,
    timeZone: invoicingTimeZone(setup),
    certificate:
      setup?.certificate == null
        ? null
        : {
            number: setup.certificate.number,
            validFrom: setup.certificate.validFrom.toISOString(),
            validUntil: setup.certificate.validUntil.toISOString(),
          },
  };
}

/** A product for the merchant console (#135). Confirmation metadata stays server-side but the instant. */
export const merchantProductToDto = (product: Product): MerchantProductDto => ({
  id: product.id,
  name: product.name,
  pricing: product.pricing.kind,
  priceCentavos:
    product.pricing.kind === 'unit' ? product.pricing.price.centavos : product.pricing.pricePerKg.centavos,
  barcode: product.barcode?.value ?? null,
  itemCode: product.pricing.kind === 'weighted' ? product.pricing.itemCode : null,
  tax: product.tax
    ? { productKey: product.tax.productKey, unitKey: product.tax.unitKey, iva: product.tax.iva }
    : null,
  taxConfirmedAt: product.taxConfirmation?.at.toISOString() ?? null,
});

/** Operations view of rejected settlements (#180): ids, integer centavos, reason and age only. */
export const needsReviewPaymentsToDto = (result: NeedsReviewPayments): NeedsReviewPaymentsDto => ({
  storeId: result.storeId,
  count: result.count,
  payments: result.payments.map((payment) => ({
    checkoutId: payment.checkoutId,
    sessionId: payment.sessionId,
    totalCentavos: payment.totalCentavos,
    checkoutStatus: payment.checkoutStatus,
    outcome: payment.outcome,
    reason: payment.reason,
    detectedAt: payment.detectedAt.toISOString(),
    ageMinutes: payment.ageMinutes,
  })),
});

/**
 * One purchase of the buyer's history (#342): the store, the instant it was paid, integer centavos,
 * the item count and the exit-pass state. No shopper identifier exists in the model, so none can
 * leak here.
 */
export const buyerPurchaseToDto = (purchase: BuyerPurchaseSummary): BuyerPurchaseDto => ({
  checkoutId: purchase.checkoutId,
  storeName: purchase.storeName,
  paidAt: purchase.paidAt.toISOString(),
  totalCentavos: purchase.totalCentavos,
  itemCount: purchase.itemCount,
  receiptStatus: purchase.receiptStatus,
  // The buyer's history also says which purchases charged nothing (#397).
  simulated: purchase.simulated,
});

/** The purchase detail: the same summary plus the basket lines that were paid (#342). */
export const buyerPurchaseDetailToDto = (purchase: BuyerPurchaseDetail): BuyerPurchaseDetailDto => ({
  ...buyerPurchaseToDto(purchase),
  lines: purchase.lines.map(lineToDto),
});
