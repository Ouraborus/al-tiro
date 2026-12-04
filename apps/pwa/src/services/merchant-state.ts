/**
 * The merchant-specific state this device keeps: the display hint of who is signed in, the last
 * store created at `/alta` and the store id last opened in `/panel`. None of it is a credential.
 */
export interface MerchantDeviceState {
  readonly merchantSession: { clear(): void };
  readonly merchantStoreRecord: { clear(): void };
}

/**
 * Every way a merchant stops being signed in — the menu, the account screen, or the API rejecting
 * the session — goes through here (#195). Leaving the store record behind made the next merchant
 * on a shared store phone open the previous merchant's store context until the API refused it.
 * The shopper's visit is not touched: the two sessions are unrelated.
 */
export function clearMerchantState(state: MerchantDeviceState): void {
  state.merchantSession.clear();
  state.merchantStoreRecord.clear();
}
