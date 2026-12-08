import type { JobRunRegistry, JobRunReport } from '../../application/ports/job-run-registry.js';

/**
 * The process-local job-run adapter (#221). One instance per process, created in the runtime
 * wiring; the scheduler writes it and `/health` reads it. Nothing else constructs it, so every
 * report lands in the snapshot `/health` serves.
 */
export class InMemoryJobRunRegistry implements JobRunRegistry {
  private readonly lastRuns = new Map<string, JobRunReport>();

  record(report: JobRunReport): void {
    this.lastRuns.set(report.job, report);
  }

  snapshot(): readonly JobRunReport[] {
    // A sorted array keeps `/health` stable between polls, whatever order the jobs ticked in.
    return [...this.lastRuns.values()].sort((a, b) => a.job.localeCompare(b.job));
  }
}
