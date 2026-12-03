import type { Result } from '@al-tiro/domain';

/**
 * Expected failures of a secret lookup:
 * - `not-found`: nothing is stored under the ref (never written, or deleted).
 * - `unavailable`: the store cannot serve the value right now (storage error, or the master key
 *   that encrypted it is not configured). Retrying or fixing configuration can help.
 * - `corrupted`: a record exists but fails authentication or decoding (tampered, truncated, or
 *   moved under another ref). It will never decrypt; the secret has to be written again.
 */
export type SecretReadError = 'not-found' | 'unavailable' | 'corrupted';

/** Expected failure of a write or delete: the backing storage refused it. */
export type SecretWriteError = 'unavailable';

/**
 * A ref is an opaque, **non-secret** identifier kept on the owning record (e.g. a store's
 * `secretRef`). It may be logged. Convention: namespace it by tenant, such as
 * `store/<storeId>/pey-api-key`. 1 to 200 characters from `[A-Za-z0-9._:/-]`.
 */
export const SECRET_REF_PATTERN = /^[A-Za-z0-9._:/-]{1,200}$/;

export const isSecretRef = (ref: string): boolean => SECRET_REF_PATTERN.test(ref);

/**
 * Throws on a malformed ref or an empty value: both are programming errors, not expected
 * failures (AGENTS.md §3). Shared by every adapter so they reject the same inputs.
 */
export function assertSecretInput(ref: string, value?: string): void {
  // Messages describe the input without echoing it: a caller could pass a value as the ref by mistake.
  if (!isSecretRef(ref)) throw new Error(`Invalid secret ref (length ${ref.length})`);
  if (value !== undefined && value.length === 0) throw new Error('Empty secret value');
}

/**
 * Port: reads secrets (merchant pey API keys, `whsec_…` webhook secrets) by ref.
 * Contract (`apps/api/test/contracts/secret-store.contract.ts`):
 * - `get(ref)` returns exactly the string last written under `ref`, or `not-found`.
 * - Expected failures are returned as `Result`s and never thrown. A malformed ref throws.
 * - Values never appear in errors, logs or anything an adapter returns other than `get`.
 */
export interface SecretReader {
  get(ref: string): Promise<Result<string, SecretReadError>>;
}

/**
 * Port: reads and writes secrets, encrypted at rest by the real adapter.
 * Contract, on top of `SecretReader`:
 * - `durable` says whether writes are encrypted at rest with the deployment's master key
 *   (`true`) or only kept in process memory by the fake (`false`). It is a capability flag, not
 *   data: the fake stays fully interchangeable for reads and writes, but a caller that records a
 *   merchant as "connected" must refuse when the credentials cannot survive a restart (#177).
 * - `put(ref, value)` stores a non-empty UTF-8 string and overwrites any previous value under
 *   that ref. Rotating a merchant's credential is a new ref, not an overwrite (see #33).
 * - `delete(ref)` is idempotent: deleting a missing ref succeeds; `get` afterwards is `not-found`.
 * - Refs are independent: writing or deleting one never changes another.
 */
export interface SecretStore extends SecretReader {
  /**
   * `true` when writes are encrypted at rest with the configured master key, `false` for the
   * in-memory fake. `ConnectPaymentAccount` uses it to refuse a connection it cannot honour (#177).
   */
  readonly durable: boolean;
  put(ref: string, value: string): Promise<Result<void, SecretWriteError>>;
  delete(ref: string): Promise<Result<void, SecretWriteError>>;
}
