import { err, ok, type Result } from '@al-tiro/domain';
import {
  assertSecretInput,
  type SecretReadError,
  type SecretStore,
  type SecretWriteError,
} from '../../application/ports/secret-store.js';

/** Fake `SecretStore`: plaintext in process memory. Tests and `ADAPTERS=fake` only. */
export class InMemorySecretStore implements SecretStore {
  /** Plaintext in process memory: a restart loses every credential (fake mode, tests). */
  readonly durable = false;
  private readonly values = new Map<string, string>();

  async get(ref: string): Promise<Result<string, SecretReadError>> {
    assertSecretInput(ref);
    const value = this.values.get(ref);
    return value === undefined ? err('not-found') : ok(value);
  }

  async put(ref: string, value: string): Promise<Result<void, SecretWriteError>> {
    assertSecretInput(ref, value);
    this.values.set(ref, value);
    return ok(undefined);
  }

  async delete(ref: string): Promise<Result<void, SecretWriteError>> {
    assertSecretInput(ref);
    this.values.delete(ref);
    return ok(undefined);
  }
}
