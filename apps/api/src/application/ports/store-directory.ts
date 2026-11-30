import type { CartRules, EmbeddedValueKind, StoreId } from '@al-tiro/domain';

/** What the shopping flow needs to know about a store. */
export interface StoreProfile {
  readonly id: StoreId;
  readonly name: string;
  /** Code printed in the store's entry QR. */
  readonly entryCode: string;
  readonly cartRules: CartRules;
  /** Whether the store's scale labels embed the weight or the price. */
  readonly scaleLabels: EmbeddedValueKind;
}

/**
 * Port: registered stores. A static adapter serves the demo store today; merchant onboarding
 * (#33) replaces it with a repository-backed adapter.
 */
export interface StoreDirectory {
  findByEntryCode(entryCode: string): Promise<StoreProfile | null>;
  findById(id: StoreId): Promise<StoreProfile | null>;
}
