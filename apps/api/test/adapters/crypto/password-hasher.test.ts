import { describe, expect, it } from 'vitest';
import { ScryptPasswordHasher } from '../../../src/adapters/crypto/scrypt-password-hasher.js';

describe('ScryptPasswordHasher', () => {
  const hasher = new ScryptPasswordHasher();
  const password = 'una-contrasena-larga';

  it('derives a salted hash that never contains the plaintext', async () => {
    const first = await hasher.hash(password);
    expect(first.hash).toMatch(/^[a-f0-9]{128}$/);
    expect(first.salt).toMatch(/^[a-f0-9]{32}$/);
    expect(first.hash).not.toContain(password);
    expect(JSON.stringify(first)).not.toContain(password);
  });

  it('uses a fresh salt, so equal passwords produce different hashes', async () => {
    const first = await hasher.hash(password);
    const second = await hasher.hash(password);
    expect(first.salt).not.toBe(second.salt);
    expect(first.hash).not.toBe(second.hash);
  });

  it('verifies only the password that produced the hash', async () => {
    const stored = await hasher.hash(password);
    expect(await hasher.verify(password, stored)).toBe(true);
    expect(await hasher.verify('otra-contrasena-larga', stored)).toBe(false);
  });

  it('answers false for malformed or truncated stored credentials instead of throwing', async () => {
    expect(await hasher.verify(password, { hash: '', salt: '' })).toBe(false);
    expect(await hasher.verify(password, { hash: 'zz', salt: '4151' })).toBe(false);
    const stored = await hasher.hash(password);
    expect(await hasher.verify(password, { hash: stored.hash.slice(0, 64), salt: stored.salt })).toBe(false);
    expect(await hasher.verify(password, { hash: `00${stored.hash.slice(2)}`, salt: stored.salt })).toBe(
      false,
    );
  });
});
