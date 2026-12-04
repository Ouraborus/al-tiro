/**
 * Outcome of a versioned save (#175).
 *
 * - `saved`: the write was applied.
 * - `stale`: the stored row's `version` differs from the `expectedVersion` the caller loaded.
 *   Nothing was written. The caller must reload (`findById`) and decide with the fresh snapshot —
 *   never overwrite blindly. A second conflict in a row is reported to a human.
 */
export type SaveOutcome = 'saved' | 'stale';
