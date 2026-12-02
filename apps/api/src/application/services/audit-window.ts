import type { Clock } from '@al-tiro/domain';

/**
 * How far back the policy looks when it reads the store's own evidence. A week is long enough to
 * see a pattern and short enough that a bad afternoon does not tax the store for a month.
 */
export const AUDIT_WINDOW_DAYS = 7;

export const auditWindowStart = (clock: Clock): Date =>
  new Date(clock.now().getTime() - AUDIT_WINDOW_DAYS * 24 * 60 * 60 * 1_000);
