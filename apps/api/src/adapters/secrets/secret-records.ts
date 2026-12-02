/**
 * One encrypted secret as persisted by `EncryptedSecretStore`. Never holds plaintext.
 * Binary fields are base64. `keyId` names the master key that encrypted it.
 */
export interface EncryptedSecretRecord {
  readonly ref: string;
  readonly keyId: string;
  /** 96-bit AES-GCM nonce, random per write. */
  readonly iv: string;
  readonly ciphertext: string;
  /** 128-bit AES-GCM authentication tag. */
  readonly authTag: string;
}

/**
 * Persistence for `EncryptedSecretStore` (internal to the secrets adapter).
 * Contract: `save` upserts by ref, `remove` is idempotent, `find` returns the last saved record
 * or null. Storage failures throw; the store turns them into `unavailable`.
 */
export interface SecretRecords {
  find(ref: string): Promise<EncryptedSecretRecord | null>;
  save(record: EncryptedSecretRecord): Promise<void>;
  remove(ref: string): Promise<void>;
}

export class InMemorySecretRecords implements SecretRecords {
  private readonly records = new Map<string, EncryptedSecretRecord>();

  async find(ref: string): Promise<EncryptedSecretRecord | null> {
    return this.records.get(ref) ?? null;
  }

  async save(record: EncryptedSecretRecord): Promise<void> {
    this.records.set(record.ref, { ...record });
  }

  async remove(ref: string): Promise<void> {
    this.records.delete(ref);
  }
}
