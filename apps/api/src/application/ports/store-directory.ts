import type { EmbeddedValueKind, PaymentMode, StoreId } from '@al-tiro/domain';

/** What the shopping flow needs to know about a store. */
export interface StoreProfile {
  readonly id: StoreId;
  readonly name: string;
  /** Code printed in the store's entry QR. */
  readonly entryCode: string;
  /** Whether the store's scale labels embed the weight or the price. */
  readonly scaleLabels: EmbeddedValueKind;
  /** `live` charges real CoDi through the account connected for the store; `demo` uses the simulated provider. */
  readonly paymentMode: PaymentMode;
  /**
   * True when the store's connected payment account cannot charge (its key was rejected or pey
   * reported the CoDi account `ERROR`). Checkout refuses with `store-not-connected` before asking
   * the provider, so no charge is attempted through stale credentials.
   */
  readonly suspended: boolean;
}

/**
 * Port: registered stores. A static adapter serves the demo store today; merchant onboarding
 * (#33) replaces it with a repository-backed adapter.
 */
export interface StoreDirectory {
  findByEntryCode(entryCode: string): Promise<StoreProfile | null>;
  findById(id: StoreId): Promise<StoreProfile | null>;
}
