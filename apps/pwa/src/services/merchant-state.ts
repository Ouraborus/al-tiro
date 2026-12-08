/**
 * The state this device keeps for the person who signed in: the display hint of the account, the
 * last store created at `/alta`, the store id last opened in `/panel`, and — on a shared phone —
 * the traces of the other roles' sessions. None of it is a credential.
 */
export interface MerchantDeviceState {
  readonly merchantSession: { clear(): void };
  readonly merchantStoreRecord: { clear(): void };
  /** A reviewer's store hint (`sessionStorage`). Optional so narrow callers stay valid. */
  readonly staffSession?: { clear(): void };
  /** The open shopper visit, if any. */
  readonly session?: { clear(): void };
  /** Scans waiting for a connection, tagged with the visit they belong to. */
  readonly scans?: { clear(): void };
}

/**
 * Every way an account stops being signed in — the menu, the account screen, a role's own sign-out
 * or the API rejecting the session — goes through here (#195). Leaving the store record behind made
 * the next account on a shared phone open the previous merchant's store context until the API
 * refused it; leaving the staff hint, the open visit or queued scans behind leaked the previous
 * person's session and shopping to whoever used the phone next.
 */
export function clearMerchantState(state: MerchantDeviceState): void {
  state.merchantSession.clear();
  state.merchantStoreRecord.clear();
  state.staffSession?.clear();
  state.session?.clear();
  state.scans?.clear();
}
