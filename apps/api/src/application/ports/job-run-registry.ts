/**
 * Port: the last tick of every scheduled job, kept in process so `/health` can show it (#221,
 * ADR-0017 phase 3).
 *
 * The scheduler in `main/server.ts` writes one report per tick; the registry keeps the latest per
 * job name and `/health` serves the snapshot. With more than one instance each process reports its
 * own last run and the `instanceId` says which one attempted it, including a tick skipped because
 * another instance held the job's `JobLease`.
 *
 * Counts, ids and timing only: job and instance ids, the outcome, the two instants, the duration
 * and one short sanitized message. Never inputs, store or shopper data, credentials or stack
 * traces. The registry is in-memory on purpose: this is a liveness/observability signal, not
 * durable state (the money path never reads it).
 */
export type JobRunOutcome = 'ran' | 'failed' | 'skipped';

/** One finished tick, as `/health` reports it. */
export interface JobRunReport {
  /** Stable job name, e.g. `reconcile-payments`; one report per name is kept. */
  readonly job: string;
  /** `ran` when the work completed, `failed` when it threw, `skipped` when the lease was taken. */
  readonly outcome: JobRunOutcome;
  /** The process that attempted the tick (the lease owner); also set for a skip. */
  readonly instanceId: string;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly durationMs: number;
  /** One short single-line message for a failure or a lease problem; `null` on success. */
  readonly detail: string | null;
}

export interface JobRunRegistry {
  /** Replaces the previous report for the same job. In-memory and best effort: a restart starts empty. */
  record(report: JobRunReport): void;
  /** The last report per job, ordered by job name; empty until a job has ticked at least once. */
  snapshot(): readonly JobRunReport[];
}
