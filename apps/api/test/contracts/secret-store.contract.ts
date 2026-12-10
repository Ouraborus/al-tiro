import { beforeEach, describe, expect, it } from 'vitest';
import type { SecretReader, SecretStore } from '../../src/application/ports/secret-store.js';

export const SAMPLE_SECRET = 'sk_live_9f2c7e1b4a6d8053';
export const SAMPLE_WEBHOOK_SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';

/**
 * Read contract every `SecretReader` passes. `setup` returns a reader that holds
 * `SAMPLE_SECRET` under `present` and nothing under `missing`.
 */
export function describeSecretReaderContract(
  name: string,
  setup: () => Promise<{ reader: SecretReader; present: string; missing: string }>,
): void {
  describe(`SecretReader contract: ${name}`, () => {
    let reader: SecretReader;
    let present: string;
    let missing: string;

    beforeEach(async () => {
      ({ reader, present, missing } = await setup());
    });

    it('returns the stored value', async () => {
      expect(await reader.get(present)).toEqual({ ok: true, value: SAMPLE_SECRET });
    });

    it('answers not-found for an unknown ref', async () => {
      expect(await reader.get(missing)).toEqual({ ok: false, error: 'not-found' });
    });

    it.each(['', 'has space', 'ü', 'x'.repeat(201)])('throws on malformed ref %#', async (ref) => {
      await expect(reader.get(ref)).rejects.toThrow(/Invalid secret ref/);
    });
  });
}

/** Full contract every writable `SecretStore` passes. `setup` returns an empty store. */
export function describeSecretStoreContract(name: string, setup: () => SecretStore): void {
  describeSecretReaderContract(name, async () => {
    const store = setup();
    await store.put('store/store-demo/pey-api-key', SAMPLE_SECRET);
    return { reader: store, present: 'store/store-demo/pey-api-key', missing: 'store/store-demo/nothing' };
  });

  describe(`SecretStore contract: ${name}`, () => {
    let store: SecretStore;
    const ref = 'store/store-ejemplo/pey-webhook-secret';

    beforeEach(() => {
      store = setup();
    });

    it('reports whether values are encrypted at rest as a durable boolean', () => {
      // The fake answers false and the real adapter true; both must expose the capability so the
      // caller can refuse to record a connection it cannot honour (#177).
      expect(typeof store.durable).toBe('boolean');
    });

    it('round-trips a value', async () => {
      expect(await store.put(ref, SAMPLE_WEBHOOK_SECRET)).toEqual({ ok: true, value: undefined });
      expect(await store.get(ref)).toEqual({ ok: true, value: SAMPLE_WEBHOOK_SECRET });
    });

    it('round-trips non-ASCII and long values exactly', async () => {
      const value = `clave-ñ-€-${'x'.repeat(4096)}`;
      await store.put(ref, value);
      expect(await store.get(ref)).toEqual({ ok: true, value });
    });

    it('overwrites on put', async () => {
      await store.put(ref, 'first-value');
      await store.put(ref, 'second-value');
      expect(await store.get(ref)).toEqual({ ok: true, value: 'second-value' });
    });

    it('answers not-found after delete, and delete is idempotent', async () => {
      await store.put(ref, SAMPLE_SECRET);
      expect(await store.delete(ref)).toEqual({ ok: true, value: undefined });
      expect(await store.get(ref)).toEqual({ ok: false, error: 'not-found' });
      expect(await store.delete(ref)).toEqual({ ok: true, value: undefined });
      expect(await store.delete('store/never/written')).toEqual({ ok: true, value: undefined });
    });

    it('keeps refs independent', async () => {
      await store.put('store/a/key', 'value-a');
      await store.put('store/b/key', 'value-b');
      await store.delete('store/a/key');
      expect(await store.get('store/a/key')).toEqual({ ok: false, error: 'not-found' });
      expect(await store.get('store/b/key')).toEqual({ ok: true, value: 'value-b' });
    });

    it('throws on a malformed ref or an empty value', async () => {
      await expect(store.put('bad ref', SAMPLE_SECRET)).rejects.toThrow(/Invalid secret ref/);
      await expect(store.delete('bad ref')).rejects.toThrow(/Invalid secret ref/);
      await expect(store.put(ref, '')).rejects.toThrow(/Empty secret value/);
    });

    it('never echoes the offending ref in the error message', async () => {
      // A value passed as the ref by mistake must not end up in an error log.
      const misplaced = `${SAMPLE_SECRET} `;
      await expect(store.put(misplaced, SAMPLE_SECRET)).rejects.toThrow(
        expect.objectContaining({ message: expect.not.stringContaining(SAMPLE_SECRET) as string }),
      );
    });
  });
}
