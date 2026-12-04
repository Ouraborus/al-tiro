import type { Clock } from '@al-tiro/domain';

/**
 * How far back the policy looks when it reads the store's own evidence. A week is long enough to
 * see a pattern and short enough that a bad afternoon does not tax the store for a month.
 */
export const AUDIT_WINDOW_DAYS = 7;

/**
 * How long the per-check evidence (receipt id, amount, time, outcome) is kept (#85). The staff
 * panel lists differences inside this window, and the maintenance run deletes checks older than
 * it. 90 days is long enough to discuss a mismatch with a customer and short enough that the
 * store's evidence is not kept forever. The operator can change it with
 * `AUDIT_EVIDENCE_RETENTION_DAYS`.
 */
export const AUDIT_EVIDENCE_RETENTION_DAYS = 90;

export const auditWindowStart = (clock: Clock): Date =>
  new Date(clock.now().getTime() - AUDIT_WINDOW_DAYS * 24 * 60 * 60 * 1_000);

/** The oldest instant the evidence list may read, given the configured retention window. */
export const auditEvidenceWindowStart = (clock: Clock, retentionDays: number): Date =>
  new Date(clock.now().getTime() - retentionDays * 24 * 60 * 60 * 1_000);
