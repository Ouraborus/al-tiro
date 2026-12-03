import {
  OPERATION_COUNTERS,
  type OperationCounter,
  type OperationCounters,
  type OperationCounts,
} from '../../application/ports/operation-counters.js';

/**
 * The process-local counter adapter (#187). One instance per process, created in the composition
 * root; nothing else constructs it, so every increment lands in the same snapshot `/health` serves.
 */
export class InMemoryOperationCounters implements OperationCounters {
  private readonly counts = new Map<OperationCounter, number>();

  increment(counter: OperationCounter): void {
    this.counts.set(counter, (this.counts.get(counter) ?? 0) + 1);
  }

  snapshot(): OperationCounts {
    const snapshot = Object.fromEntries(
      OPERATION_COUNTERS.map((counter) => [counter, this.counts.get(counter) ?? 0]),
    );
    return snapshot as OperationCounts;
  }
}
