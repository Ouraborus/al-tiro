import type { CodiStatus, Result } from '@al-tiro/domain';

/**
 * Expected failures of a payment-account verification:
 * - `invalid-key`: the provider rejected the API key (revoked, wrong, or not the merchant's).
 * - `invalid-account`: the key is valid but the given bank account does not exist / is not that
 *   key's account.
 * - `provider-unavailable`: the provider could not answer (network, timeout, 5xx, 429).
 */
export type PaymentAccountVerifierError = 'invalid-key' | 'invalid-account' | 'provider-unavailable';

/**
 * Port: checks a merchant's pey credentials against pey before Al Tiro stores them.
 *
 * Two reads, both authenticated with the merchant's own key:
 * - `verifyApiKey` calls `GET /transaction/api-key`, which proves the key is accepted.
 * - `readCodiStatus` calls `GET /bank-account/{bankAccountId}` and returns pey's `codiStatus`
 *   (`PENDING` until Banxico activates the CoDi account, then `ACTIVE` or `ERROR`).
 *
 * Adapters: `PeyPaymentAccountVerifier` (real) and `FakePaymentAccountVerifier` (ADAPTERS=fake,
 * answers PENDING by default and is scriptable). Both pass
 * `apps/api/test/contracts/payment-account-verifier.contract.ts`. Failure messages and logs
 * never carry the key.
 */
export interface PaymentAccountVerifier {
  verifyApiKey(apiKey: string): Promise<Result<void, PaymentAccountVerifierError>>;
  readCodiStatus(
    apiKey: string,
    bankAccountId: string,
  ): Promise<Result<CodiStatus | null, PaymentAccountVerifierError>>;
}
