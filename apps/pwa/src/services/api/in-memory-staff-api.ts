import type {
  AuditSummaryDto,
  RecentDifferenceDto,
  RecentDifferencesDto,
  StaffReceiptDto,
  StaffStoresDto,
  VerificationDto,
} from '@al-tiro/contracts';
import { failure, success, type ApiErrorCode, type ApiResult } from './shopper-api';
import type { StaffApi } from './staff-api';

export interface InMemoryStaffApiOptions {
  readonly store?: { readonly id: string; readonly name: string };
  /** Overrides the reviewer's stores; `[]` scripts a reviewer with no assignment (#336). */
  readonly stores?: readonly { readonly id: string; readonly name: string }[];
  /** What verification answers. Defaults to a valid, paid receipt of two products. */
  readonly verification?: VerificationDto | ((qrToken: string) => VerificationDto);
  /** When set, the reviewer's account-session read fails with this API code (ADR-0020). */
  readonly meFail?: ApiErrorCode | null;
  /** When set, receipt verification fails with this API code. */
  readonly verifyFail?: ApiErrorCode | null;
  /**
   * Failures to answer before the scripted verification answers, in order (#298): a test can
   * script a lost response and then the successful retry of the same scan.
   */
  readonly verifyFailures?: readonly ApiErrorCode[];
  /** Seeded differences for the staff panel (#85); newest first, empty by default. */
  readonly differences?: readonly RecentDifferenceDto[];
  /** Receipts the panel can open, by receipt id (#85). */
  readonly receipts?: Readonly<Record<string, StaffReceiptDto>>;
  /** When set, the differences and receipt reads fail with this API code (#85). */
  readonly differencesFail?: ApiErrorCode | null;
}

const VALID_RECEIPT: VerificationDto = {
  verdict: 'valid',
  receipt: {
    receiptId: 'r-demo',
    storeName: 'Súper Al Tiro Demo',
    lines: [
      {
        kind: 'unit',
        key: 'p-leche',
        productId: 'p-leche',
        name: 'Leche entera 1 L',
        unitPriceCentavos: 2_650,
        quantity: 1,
        totalCentavos: 2_650,
      },
      {
        kind: 'unit',
        key: 'p-pan',
        productId: 'p-pan',
        name: 'Pan de caja',
        unitPriceCentavos: 4_200,
        quantity: 1,
        totalCentavos: 4_200,
      },
    ],
    totalCentavos: 6_850,
    subtotalCentavos: 6_850,
    discounts: [],
    paidAt: '2026-12-01T12:01:00.000Z',
    paymentReference: 'SPEI-DEMO-1',
    verificationCount: 0,
    firstVerifiedAt: null,
    simulated: false,
  },
  check: { required: true, reason: 'spot-check' },
};

/**
 * Adapter: a scripted staff API. It trusts the account session like the real API trusts the
 * reviewer's cookie after checking the role; there is no second credential to script.
 */
export class InMemoryStaffApi implements StaffApi {
  /** Every scan the screen asked about, with its idempotency key (#298). */
  readonly verifyRequests: { readonly qrToken: string; readonly scanId: string }[] = [];
  readonly checkOutcomes: string[] = [];
  checks = 0;
  mismatches = 0;
  /** The store each summary request asked about, in order (#339). */
  readonly summaryStoreIds: (string | undefined)[] = [];
  /** The store and `limit` each recent-differences request asked for, in order (#85, #339). */
  readonly recentDifferencesStoreIds: (string | undefined)[] = [];
  readonly recentDifferencesLimits: (number | undefined)[] = [];
  /** The receipt ids each open request asked for, in order (#85). */
  readonly receiptRequests: string[] = [];
  /** The store each open request asked about, in order (#339). */
  readonly receiptStoreIds: (string | undefined)[] = [];

  private readonly verifyFailuresLeft: ApiErrorCode[];

  constructor(private readonly options: InMemoryStaffApiOptions = {}) {
    this.verifyFailuresLeft = [...(options.verifyFailures ?? [])];
  }

  /** The reviewer's stores, as the cookie call answers them (ADR-0020, #336). */
  async me(): Promise<ApiResult<StaffStoresDto>> {
    const fail = this.options.meFail ?? null;
    if (fail !== null) return failure(fail, fail === 'unauthorized' ? 401 : 500);
    const stores = (
      this.options.stores ?? [this.options.store ?? { id: 'store-demo', name: 'Súper Al Tiro Demo' }]
    ).map((store) => ({ id: store.id, name: store.name }));
    return success({ stores }, 200);
  }

  async recordCheck(receiptId: string, outcome: 'matched' | 'mismatch'): Promise<ApiResult<AuditSummaryDto>> {
    this.checkOutcomes.push(`${receiptId}:${outcome}`);
    this.checks += 1;
    if (outcome === 'mismatch') this.mismatches += 1;
    return success({ checks: this.checks, mismatches: this.mismatches }, 200);
  }

  async getAuditSummary(storeId?: string): Promise<ApiResult<AuditSummaryDto>> {
    this.summaryStoreIds.push(storeId);
    return success({ checks: this.checks, mismatches: this.mismatches }, 200);
  }

  async getRecentDifferences(storeId?: string, limit = 20): Promise<ApiResult<RecentDifferencesDto>> {
    this.recentDifferencesStoreIds.push(storeId);
    this.recentDifferencesLimits.push(limit);
    const fail = this.options.differencesFail ?? null;
    if (fail !== null) return failure(fail, statusFor(fail));
    return success(
      {
        storeId: storeId ?? this.options.store?.id ?? 'store-demo',
        differences: (this.options.differences ?? []).slice(0, limit),
      },
      200,
    );
  }

  async getReceipt(receiptId: string, storeId?: string): Promise<ApiResult<StaffReceiptDto>> {
    this.receiptRequests.push(receiptId);
    this.receiptStoreIds.push(storeId);
    const fail = this.options.differencesFail ?? null;
    if (fail !== null) return failure(fail, statusFor(fail));
    const receipt = this.options.receipts?.[receiptId];
    return receipt === undefined ? failure('receipt-not-found', 404) : success(receipt, 200);
  }

  async verifyReceipt(qrToken: string, scanId: string): Promise<ApiResult<VerificationDto>> {
    this.verifyRequests.push({ qrToken, scanId });
    // The scripted answer is the same for a repeated scanId, like the API's replayed scan (#298).
    const verifyFail = this.verifyFailuresLeft.shift() ?? this.options.verifyFail ?? null;
    if (verifyFail !== null) return failure(verifyFail, statusFor(verifyFail));
    const scripted = this.options.verification ?? VALID_RECEIPT;
    return success(typeof scripted === 'function' ? scripted(qrToken) : scripted, 200);
  }
}

/** The HTTP status the real API answers for each failure, so tests see the same shape. */
const statusFor = (code: ApiErrorCode): number => {
  switch (code) {
    case 'network-unavailable':
      return 0;
    case 'unauthorized':
      return 401;
    case 'rate-limited':
      return 429;
    case 'validation-failed':
      return 422;
    default:
      return 500;
  }
};
