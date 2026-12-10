import type { Logger } from '../../application/ports/logger.js';

/**
 * `OPERATOR_REVIEWERS`/`OPERATOR_REVIEWER_PASSWORD` were retired by #336: sellers now create
 * their reviewers through the API (`/alta`), with a store assignment each. A running Render
 * service may still carry the old variables, so the API must not fail to boot over them; it logs
 * one warning and keeps going. Accounts the old provisioning created keep working (their legacy
 * `storeId` was copied into an assignment by migration 22).
 */
export const RETIRED_OPERATOR_REVIEWERS_WARNING =
  'OPERATOR_REVIEWERS is no longer read; sellers manage reviewers at /alta';

/** Logs the single retirement warning when a deployment still carries either retired variable. */
export function warnRetiredEnv(logger: Logger, env: NodeJS.ProcessEnv): void {
  if (env['OPERATOR_REVIEWERS'] || env['OPERATOR_REVIEWER_PASSWORD']) {
    logger.warn(RETIRED_OPERATOR_REVIEWERS_WARNING);
  }
}
