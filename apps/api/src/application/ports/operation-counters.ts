/**
 * Port: in-process counters for the money path (#187). Counts only — never amounts, ids, phone
 * numbers, tokens or any personal data — so the snapshot can be exposed by `/health` and read by
 * an operator when a report arrives.
 *
 * The counters are per process. With one instance that is the whole picture; if the API ever runs
 * on several instances, each reports its own and they would be summed by the monitoring layer
 * (the same limitation as the in-memory event bus, docs/ARCHITECTURE.md "Scalability notes").
 */
export const OPERATION_COUNTERS = [
  /** A checkout aggregate reached the database (the provider call happens after). */
  'checkoutsCreated',
  /** The payment provider accepted a CoDi payment request for a checkout. */
  'chargesRequested',
  /** A provider webhook was authentic and the settlement changed the checkout/failed it. */
  'webhooksAccepted',
  /** An authentic webhook repeated state we already had (idempotency worked). */
  'webhooksDuplicate',
  /** A delivery that could not be authenticated or whose store is not connected. */
  'webhooksRejected',
  /** An authentic delivery that does not name a checkout this deployment knows. */
  'webhooksIgnored',
  /** A settlement the checkout state could not accept (e.g. a different amount): a human must look. */
  'settlementsNeedsReview',
  /** Reconciliation sweeps started. */
  'reconciliationsRun',
  /** Reconciliation sweeps that threw; the next sweep retries. */
  'reconciliationsFailed',
] as const;

export type OperationCounter = (typeof OPERATION_COUNTERS)[number];

/** A complete, zero-filled reading. Every counter is always present, so dashboards never guess. */
export type OperationCounts = Readonly<Record<OperationCounter, number>>;

/** A fresh all-zero reading (a mutable copy, so callers can build a snapshot from it). */
export function zeroOperationCounts(): OperationCounts {
  return Object.fromEntries(OPERATION_COUNTERS.map((counter) => [counter, 0])) as OperationCounts;
}

export interface OperationCounters {
  increment(counter: OperationCounter): void;
  /** A reading that does not change when the counters do. */
  snapshot(): OperationCounts;
}
