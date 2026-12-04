import type { PaymentAccountDto, StoreProfileDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import type { ApiErrorCode } from '../../services/api/shopper-api';
import { clearMerchantState } from '../../services/merchant-state';
import { isSessionInvalid, type MerchantSession } from '../../services/merchant-session';
import {
  connectError,
  fieldsProblem,
  rotateError,
  type ConnectFields,
  type PaymentsError,
} from './merchant-payments-state';

export type PaymentsResult =
  | { readonly ok: true; readonly account: PaymentAccountDto }
  | { readonly ok: false; readonly error: PaymentsError }
  /** The merchant's session is gone: the account screen has to be shown again. */
  | { readonly ok: false; readonly error: 'session' };

/** A failed read of the whole step: classified by the shared error system (ADR-0015). */
export type LoadPaymentsResult =
  | { readonly ok: true; readonly account: PaymentAccountDto }
  | { readonly ok: false; readonly error: 'session' }
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

/**
 * `/alta` step 2: read the store's payment account, hand the merchant's own pey credentials over
 * once, and re-read pey's CoDi status. Secrets are sent to the API and never stored or rendered
 * again; the service also forgets them as soon as the call is over.
 */
export class PaymentsService {
  constructor(private readonly services: AppServices) {}

  session(): MerchantSession | null {
    return this.services.merchantSession.load();
  }

  async load(storeId: string): Promise<LoadPaymentsResult> {
    if (!this.services.merchantSession.load()) return { ok: false, error: 'session' };

    const result = await this.services.merchantApi.getPaymentAccount(storeId);
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { ok: false, error: 'session' };
      }
      return { ok: false, error: 'failed', failure: apiError(result.error, result.status, result) };
    }
    return { ok: true, account: result.value };
  }

  async connect(storeId: string, fields: ConnectFields): Promise<PaymentsResult> {
    const problem = fieldsProblem(fields);
    if (problem) return { ok: false, error: problem };

    if (!this.services.merchantSession.load()) return { ok: false, error: 'session' };

    const apiKey = fields.apiKey.trim();
    const webhookSecret = fields.webhookSecret.trim();
    const apiKeyId = fields.apiKeyId.trim();
    const bankAccountId = fields.bankAccountId.trim();
    const result = await this.services.merchantApi.connectPaymentAccount(storeId, {
      apiKey,
      webhookSecret,
      ...(apiKeyId ? { apiKeyId } : {}),
      ...(bankAccountId ? { bankAccountId } : {}),
    });
    if (!result.ok) return this.failure(result.error, connectError);
    return { ok: true, account: result.value };
  }

  /**
   * Rotation (issue #109): replace the store's pey key and webhook secret. Charging switches to
   * the new key immediately; the API keeps the retired webhook secret verifying deliveries during
   * the overlap window and reports when it stops in `previousWebhookSecretExpiresAt`.
   */
  async rotate(storeId: string, fields: ConnectFields): Promise<PaymentsResult> {
    const problem = fieldsProblem(fields);
    if (problem) return { ok: false, error: problem };

    if (!this.services.merchantSession.load()) return { ok: false, error: 'session' };

    const apiKey = fields.apiKey.trim();
    const webhookSecret = fields.webhookSecret.trim();
    const apiKeyId = fields.apiKeyId.trim();
    const bankAccountId = fields.bankAccountId.trim();
    const result = await this.services.merchantApi.rotatePaymentAccount(storeId, {
      apiKey,
      webhookSecret,
      ...(apiKeyId ? { apiKeyId } : {}),
      ...(bankAccountId ? { bankAccountId } : {}),
    });
    if (!result.ok) return this.failure(result.error, rotateError);
    return { ok: true, account: result.value };
  }

  async refresh(storeId: string): Promise<PaymentsResult> {
    if (!this.services.merchantSession.load()) return { ok: false, error: 'session' };

    const result = await this.services.merchantApi.refreshPaymentAccount(storeId);
    if (!result.ok) return this.failure(result.error, connectError);
    return { ok: true, account: result.value };
  }

  /** Offboarding: deletes the credentials at the API and returns the empty connect state. */
  async disconnect(storeId: string): Promise<PaymentsResult> {
    if (!this.services.merchantSession.load()) return { ok: false, error: 'session' };

    const result = await this.services.merchantApi.disconnectPaymentAccount(storeId);
    if (!result.ok) return this.failure(result.error, connectError);
    return { ok: true, account: result.value };
  }

  /** The store this device created, for the entry link once charges are live. */
  storeRecord(): StoreProfileDto | null {
    return this.services.merchantStoreRecord.load();
  }

  private failure(code: ApiErrorCode, map: (code: ApiErrorCode) => PaymentsError): PaymentsResult {
    if (isSessionInvalid(code)) {
      clearMerchantState(this.services);
      return { ok: false, error: 'session' };
    }
    return { ok: false, error: map(code) };
  }
}
