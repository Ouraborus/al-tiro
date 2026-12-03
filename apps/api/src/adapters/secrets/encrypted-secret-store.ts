import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { err, ok, type Result } from '@al-tiro/domain';
import type { Logger } from '../../application/ports/logger.js';
import {
  assertSecretInput,
  type SecretReadError,
  type SecretStore,
  type SecretWriteError,
} from '../../application/ports/secret-store.js';
import type { EncryptedSecretRecord, SecretRecords } from './secret-records.js';

/** A 256-bit AES key and the id stored next to every value it encrypts. */
export interface MasterKey {
  readonly id: string;
  readonly key: Uint8Array;
}

export interface EncryptedSecretStoreOptions {
  readonly records: SecretRecords;
  /** Encrypts every write; also decrypts. */
  readonly activeKey: MasterKey;
  /** Retired keys, still accepted for decryption so the master key can rotate. */
  readonly previousKeys?: readonly MasterKey[];
  /** Receives refs and key ids only, never values. */
  readonly logger?: Logger;
}

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Real `SecretStore`: AES-256-GCM (`node:crypto`) with a random 96-bit IV per write and the ref
 * as additional authenticated data, so a record copied under another ref fails to decrypt.
 * Each record carries the id of its master key; previous keys keep old records readable after a
 * rotation (re-`put` a value to re-encrypt it under the active key). See ADR-0006.
 */
export class EncryptedSecretStore implements SecretStore {
  /**
   * Ciphertext at rest under the deployment's master key (ADR-0006). The operator still owns its
   * durability: `DATABASE_PATH` must be on a persistent disk (docs/OPERATIONS.md, #177).
   */
  readonly durable = true;
  private readonly records: SecretRecords;
  private readonly active: MasterKey;
  private readonly keys: ReadonlyMap<string, Uint8Array>;
  private readonly logger: Logger | undefined;

  constructor(options: EncryptedSecretStoreOptions) {
    const all = [options.activeKey, ...(options.previousKeys ?? [])];
    const keys = new Map<string, Uint8Array>();
    for (const { id, key } of all) {
      if (!id) throw new Error('Master key id must not be empty');
      if (key.length !== KEY_BYTES) throw new Error(`Master key ${id} must be ${KEY_BYTES} bytes`);
      if (keys.has(id)) throw new Error(`Duplicate master key id ${id}`);
      // Own copy: a caller zeroing or reusing its buffer must not change the store's keys.
      keys.set(id, Buffer.from(key));
    }
    this.records = options.records;
    this.active = { id: options.activeKey.id, key: keys.get(options.activeKey.id) as Uint8Array };
    this.keys = keys;
    this.logger = options.logger;
  }

  async get(ref: string): Promise<Result<string, SecretReadError>> {
    assertSecretInput(ref);
    let record: EncryptedSecretRecord | null;
    try {
      record = await this.records.find(ref);
    } catch (error) {
      this.storageFailure('read', ref, error);
      return err('unavailable');
    }
    if (!record) return err('not-found');

    const key = this.keys.get(record.keyId);
    if (!key) {
      this.logger?.error('Secret encrypted with a master key that is not configured', {
        ref,
        keyId: record.keyId,
      });
      return err('unavailable');
    }
    const plaintext = decrypt(key, record, ref);
    if (plaintext === null) {
      this.logger?.error('Secret record failed authentication', { ref, keyId: record.keyId });
      return err('corrupted');
    }
    return ok(plaintext);
  }

  async put(ref: string, value: string): Promise<Result<void, SecretWriteError>> {
    assertSecretInput(ref, value);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.active.key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(ref, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const record: EncryptedSecretRecord = {
      ref,
      keyId: this.active.id,
      iv: iv.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
      authTag: cipher.getAuthTag().toString('base64'),
    };
    try {
      await this.records.save(record);
      return ok(undefined);
    } catch (error) {
      this.storageFailure('write', ref, error);
      return err('unavailable');
    }
  }

  async delete(ref: string): Promise<Result<void, SecretWriteError>> {
    assertSecretInput(ref);
    try {
      await this.records.remove(ref);
      return ok(undefined);
    } catch (error) {
      this.storageFailure('delete', ref, error);
      return err('unavailable');
    }
  }

  private storageFailure(operation: string, ref: string, error: unknown): void {
    this.logger?.error('Secret storage failed', {
      operation,
      ref,
      cause: error instanceof Error ? error.name : 'unknown',
    });
  }
}

/** Returns null for any record that does not authenticate under `key` and `ref`. */
function decrypt(key: Uint8Array, record: EncryptedSecretRecord, ref: string): string | null {
  const iv = strictBase64(record.iv);
  const tag = strictBase64(record.authTag);
  const ciphertext = strictBase64(record.ciphertext);
  if (!iv || iv.length !== IV_BYTES || !tag || tag.length !== TAG_BYTES || !ciphertext) return null;
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(ref, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** `Buffer.from(…, 'base64')` silently skips bad characters; reject anything that does not round-trip. */
function strictBase64(text: string): Buffer | null {
  const bytes = Buffer.from(text, 'base64');
  return bytes.toString('base64') === text ? bytes : null;
}
