import type {
  BuyerPurchaseDetailDto,
  BuyerPurchaseReceiptStatusDto,
  BuyerPurchasesDto,
} from '@al-tiro/contracts';
import { apiError, type ApiErrorMeta, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import type { ApiErrorCode } from '../../services/api/shopper-api';
import { clearMerchantState } from '../../services/merchant-state';
import { isSessionInvalid } from '../../services/merchant-session';

/** One page of the buyer's history, or why it could not be read. */
export type PurchasesPageResult =
  | { readonly ok: true; readonly page: BuyerPurchasesDto }
  /** The API rejected the account session: the screen sends the buyer back to sign in. */
  | { readonly ok: false; readonly error: 'session' }
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

/** One purchase with its lines, or why it could not be read. */
export type PurchaseDetailResult =
  | { readonly ok: true; readonly purchase: BuyerPurchaseDetailDto }
  | { readonly ok: false; readonly error: 'session' }
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

/** A refused call: the session is gone, or it is a failure the shared error system presents. */
type Refusal =
  | { readonly ok: false; readonly error: 'session' }
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

/**
 * The buyer's purchase history (#343): what the API kept from the paid checkouts. Nothing is
 * computed or cached here: the list, the lines and every total come from `GET /v1/buyer/purchases`
 * and its detail, and a rejected account session clears the device hint like every other role.
 */
export class PurchasesService {
  constructor(private readonly services: AppServices) {}

  async list(before?: string): Promise<PurchasesPageResult> {
    const result = await this.services.api.listPurchases(before);
    return result.ok ? { ok: true, page: result.value } : this.refuse(result.error, result.status, result);
  }

  async detail(checkoutId: string): Promise<PurchaseDetailResult> {
    const result = await this.services.api.getPurchase(checkoutId);
    return result.ok
      ? { ok: true, purchase: result.value }
      : this.refuse(result.error, result.status, result);
  }

  /**
   * Whether the receipt of this purchase can be opened on this device: it must still be valid and
   * it must be the visit this phone is holding, or `/comprobante` would show nothing (#343). Any
   * other purchase is read here, but its receipt is not reachable from this device.
   */
  async receiptIsHere(purchase: {
    readonly checkoutId: string;
    readonly receiptStatus: BuyerPurchaseReceiptStatusDto;
  }): Promise<boolean> {
    if (purchase.receiptStatus !== 'valid') return false;
    const session = this.services.session.load();
    if (!session) return false;
    const checkout = await this.services.api.getCheckout(session.sessionId);
    return checkout.ok && checkout.value.id === purchase.checkoutId;
  }

  /**
   * A failed read, in the terms the screen reasons about. These endpoints are for one role, so an
   * invalid session never retries a dead cookie: the device hint is cleared and the sign-in opens.
   */
  private refuse(
    code: ApiErrorCode,
    status: number,
    meta: Pick<ApiErrorMeta, 'requestId' | 'retryAfterSeconds'>,
  ): Refusal {
    if (isSessionInvalid(code)) {
      clearMerchantState(this.services);
      return { ok: false, error: 'session' };
    }
    return { ok: false, error: 'failed', failure: apiError(code, status, meta) };
  }
}
