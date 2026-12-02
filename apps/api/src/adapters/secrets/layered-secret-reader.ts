import { err, type Result } from '@al-tiro/domain';
import type { SecretReadError, SecretReader } from '../../application/ports/secret-store.js';

/**
 * Reads from several sources in order: the first answer other than `not-found` wins. Lets the
 * deployment's own credentials (environment, for the seeded `katia` store) sit in front of the
 * encrypted per-store secrets without either knowing about the other.
 */
export class LayeredSecretReader implements SecretReader {
  constructor(private readonly layers: readonly SecretReader[]) {}

  async get(ref: string): Promise<Result<string, SecretReadError>> {
    for (const layer of this.layers) {
      const value = await layer.get(ref);
      if (value.ok || value.error !== 'not-found') return value;
    }
    return err('not-found');
  }
}
