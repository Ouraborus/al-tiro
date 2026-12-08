import type {
  AuditSummaryDto,
  RecentDifferenceDto,
  RecentDifferencesDto,
  StaffReceiptDto,
  StaffStoreDto,
  VerificationDto,
} from '@al-tiro/contracts';
import { failure, success, type ApiErrorCode, type ApiResult } from './shopper-api';
import type { StaffApi } from './staff-api';

export interface InMemoryStaffApiOptions {
  readonly storeCode?: string;
  readonly pin?: string;
  readonly token?: string;
  readonly store?: { readonly id: string; readonly name: string };
  /** What verification answers. Defaults to a valid, paid receipt of two products. */
  readonly verification?: VerificationDto | ((qrToken: string) => VerificationDto);
  /** When set, sign-in fails with this API code (429 for `rate-limited`, 400 otherwise). */
  readonly fail?: ApiErrorCode | null;
  /** When set, the reviewer's account-session read fails with this API code (ADR-0020). */
  readonly meFail?: ApiErrorCode | null;
  /** When set, receipt verification fails with this API code. */
  readonly verifyFail?: ApiErrorCode | null;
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
    paidAt: '2026-12-01T12:01:00.000Z',
    paymentReference: 'SPEI-DEMO-1',
    verificationCount: 0,
    firstVerifiedAt: null,
  },
  check: { required: true, reason: 'spot-check' },
} as VerificationDto;

/** Adapter: a scripted staff API. Signs in with one PIN and answers with one verdict. */
export class InMemoryStaffApi implements StaffApi {
  signInRequests: string[] = [];
  verifyRequests: string[] = [];
  readonly checkOutcomes: string[] = [];
  checks = 0;
  mismatches = 0;
  /** The `limit` each recent-differences request asked for, in order (#85). */
  readonly recentDifferencesLimits: (number | undefined)[] = [];
  /** The receipt ids each open request asked for, in order (#85). */
  readonly receiptRequests: string[] = [];

  constructor(private readonly options: InMemoryStaffApiOptions = {}) {}

  /** The reviewer's store, as the cookie call answers it (ADR-0020). */
  async me(): Promise<ApiResult<StaffStoreDto>> {
    const fail = this.options.meFail ?? null;
    if (fail !== null) return failure(fail, fail === 'unauthorized' ? 401 : 500);
    return success({ store: this.options.store ?? { id: 'store-demo', name: 'Súper Al Tiro Demo' } }, 200);
  }

  async signIn(storeCode: string, pin: string): Promise<ApiResult<ReturnType<typeof session>>> {
    this.signInRequests.push(`${storeCode}:${pin}`);
    const fail = this.options.fail ?? null;
    if (fail !== null) return failure(fail, fail === 'rate-limited' ? 429 : 400);
    const expectedCode = this.options.storeCode ?? 'demo';
    const expectedPin = this.options.pin ?? '4821';
    if (storeCode !== expectedCode || pin !== expectedPin) return failure('invalid-credentials', 401);
    return success(session(this.options), 200);
  }

  async recordCheck(
    token: string | null,
    receiptId: string,
    outcome: 'matched' | 'mismatch',
  ): Promise<ApiResult<AuditSummaryDto>> {
    // `null` is the reviewer's cookie session: the fake trusts it, like the real API trusts the
    // account cookie after checking the role.
    if (token !== null && token !== (this.options.token ?? 'staff-token')) {
      return failure('unauthorized', 401);
    }
    this.checkOutcomes.push(`${receiptId}:${outcome}`);
    this.checks += 1;
    if (outcome === 'mismatch') this.mismatches += 1;
    return success({ checks: this.checks, mismatches: this.mismatches }, 200);
  }

  async getAuditSummary(token: string | null): Promise<ApiResult<AuditSummaryDto>> {
    // `null` is the reviewer's cookie session: the fake trusts it, like the real API trusts the
    // account cookie after checking the role.
    if (token !== null && token !== (this.options.token ?? 'staff-token')) {
      return failure('unauthorized', 401);
    }
    return success({ checks: this.checks, mismatches: this.mismatches }, 200);
  }

  async getRecentDifferences(token: string | null, limit = 20): Promise<ApiResult<RecentDifferencesDto>> {
    this.recentDifferencesLimits.push(limit);
    // `null` is the reviewer's cookie session: the fake trusts it, like the real API trusts the
    // account cookie after checking the role.
    if (token !== null && token !== (this.options.token ?? 'staff-token')) {
      return failure('unauthorized', 401);
    }
    const fail = this.options.differencesFail ?? null;
    if (fail !== null) return failure(fail, statusFor(fail));
    return success(
      {
        storeId: this.options.store?.id ?? 'store-demo',
        differences: (this.options.differences ?? []).slice(0, limit),
      },
      200,
    );
  }

  async getReceipt(token: string | null, receiptId: string): Promise<ApiResult<StaffReceiptDto>> {
    this.receiptRequests.push(receiptId);
    // `null` is the reviewer's cookie session: the fake trusts it, like the real API trusts the
    // account cookie after checking the role.
    if (token !== null && token !== (this.options.token ?? 'staff-token')) {
      return failure('unauthorized', 401);
    }
    const fail = this.options.differencesFail ?? null;
    if (fail !== null) return failure(fail, statusFor(fail));
    const receipt = this.options.receipts?.[receiptId];
    return receipt === undefined ? failure('receipt-not-found', 404) : success(receipt, 200);
  }

  async verifyReceipt(token: string | null, qrToken: string): Promise<ApiResult<VerificationDto>> {
    this.verifyRequests.push(qrToken);
    // `null` is the reviewer's cookie session: the fake trusts it, like the real API trusts the
    // account cookie after checking the role.
    if (token !== null && token !== (this.options.token ?? 'staff-token')) {
      return failure('unauthorized', 401);
    }
    const verifyFail = this.options.verifyFail ?? null;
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

const session = (options: InMemoryStaffApiOptions) => ({
  token: options.token ?? 'staff-token',
  store: options.store ?? { id: 'store-demo', name: 'Súper Al Tiro Demo' },
});
