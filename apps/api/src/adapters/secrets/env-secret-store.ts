import { err, ok, type Result } from '@al-tiro/domain';
import {
  assertSecretInput,
  type SecretReadError,
  type SecretReader,
} from '../../application/ports/secret-store.js';

/**
 * Read-only `SecretReader` over environment variables: each ref maps to one variable name.
 * Serves deployment-level credentials (the seeded `katia` store's pey key) and tests.
 * An unset or blank variable reads as `not-found`.
 */
export class EnvSecretStore implements SecretReader {
  private readonly values: ReadonlyMap<string, string>;

  /** `variables` maps each ref to the environment variable that holds its value. */
  constructor(env: NodeJS.ProcessEnv, variables: Readonly<Record<string, string>>) {
    const values = new Map<string, string>();
    for (const [ref, name] of Object.entries(variables)) {
      assertSecretInput(ref);
      const value = env[name]?.trim();
      if (value) values.set(ref, value);
    }
    this.values = values;
  }

  async get(ref: string): Promise<Result<string, SecretReadError>> {
    assertSecretInput(ref);
    const value = this.values.get(ref);
    return value === undefined ? err('not-found') : ok(value);
  }
}
