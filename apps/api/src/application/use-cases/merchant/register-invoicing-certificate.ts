import { err, ok, type MerchantId, type Result, type Store, type StoreId } from '@al-tiro/domain';
import type { Clock } from '../../ports/clock.js';
import type { InvoicingGateway, RegisterIssuerError } from '../../ports/invoicing-gateway.js';
import type { Logger } from '../../ports/logger.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import { findOwnedStore } from './store-access.js';

export interface RegisterInvoicingCertificateInput {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
  readonly certificate: Uint8Array;
  readonly privateKey: Uint8Array;
  readonly password: string;
}

/**
 * - `invoicing-unavailable`: no PAC is configured on this deployment, or it cannot be reached.
 * - `invoicing-not-configured`: the store has no issuer profile, or another system invoices it.
 * - `certificate-*`: the PAC refused the CSD, with the reason the merchant can act on.
 */
export type RegisterInvoicingCertificateError =
  | 'store-not-found'
  | 'invoicing-unavailable'
  | 'invoicing-not-configured'
  | 'certificate-invalid'
  | 'certificate-rfc-mismatch'
  | 'certificate-expired'
  | 'certificate-revoked';

export interface RegisterInvoicingCertificateDependencies {
  readonly stores: StoreRepository;
  /** `null` when `INVOICING_PROVIDER=off`. */
  readonly invoicing: InvoicingGateway | null;
  readonly clock: Clock;
  readonly logger?: Logger;
}

const GATEWAY_ERRORS: Record<RegisterIssuerError, RegisterInvoicingCertificateError> = {
  // The profile was validated when it was saved; the PAC disagreeing is a CSD problem to fix.
  'invalid-issuer': 'invoicing-not-configured',
  'csd-invalid': 'certificate-invalid',
  'csd-rfc-mismatch': 'certificate-rfc-mismatch',
  'csd-expired': 'certificate-expired',
  'csd-revoked': 'certificate-revoked',
  'provider-unavailable': 'invoicing-unavailable',
  timeout: 'invoicing-unavailable',
};

/**
 * Hands the merchant's CSD to the PAC and records what it accepted (#122, ADR-0013): certificate
 * number, RFC and validity. The `.key` bytes and the password are passed through and never stored,
 * logged or returned.
 */
export class RegisterInvoicingCertificate {
  constructor(private readonly deps: RegisterInvoicingCertificateDependencies) {}

  async execute(
    input: RegisterInvoicingCertificateInput,
  ): Promise<Result<Store, RegisterInvoicingCertificateError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return err(owned.error);
    if (this.deps.invoicing === null) return err('invoicing-unavailable');

    const setup = owned.value.invoicing;
    if (setup === null || setup.mode !== 'al-tiro') return err('invoicing-not-configured');

    const registered = await this.deps.invoicing.registerIssuer({
      storeId: input.storeId,
      issuer: setup.issuer,
      certificate: input.certificate,
      privateKey: input.privateKey,
      password: input.password,
    });
    if (!registered.ok) {
      const error = GATEWAY_ERRORS[registered.error];
      // Counts only: never the certificate, the key or the password.
      if (error === 'invoicing-unavailable')
        this.deps.logger?.warn('invoicing provider unavailable while registering a CSD', {
          storeId: input.storeId,
        });
      return err(error);
    }

    const { certificateNumber, rfc, validFrom, validUntil } = registered.value;
    // The PAC checked the CSD against the profile; a different RFC here would be its bug.
    if (rfc !== setup.issuer.rfc) return err('certificate-rfc-mismatch');
    const store = owned.value.withInvoicingCertificate(
      { number: certificateNumber, rfc, validFrom, validUntil },
      this.deps.clock.now(),
    );
    await this.deps.stores.save(store);
    return ok(store);
  }
}
