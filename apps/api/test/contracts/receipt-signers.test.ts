import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Ed25519ReceiptSigner } from '../../src/adapters/crypto/ed25519-receipt-signer.js';
import { HmacReceiptSigner } from '../../src/adapters/crypto/hmac-receipt-signer.js';
import { describeReceiptSignerContract, sampleClaims } from './receipt-signer.contract.js';

const ed25519Key = (keyId: string) => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    keyId,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
};

describeReceiptSignerContract('Ed25519ReceiptSigner', () => {
  const key = ed25519Key('k1');
  const otherKey = ed25519Key('k1'); // same id, different key → signature must fail
  return { signer: new Ed25519ReceiptSigner([key], 'k1'), other: new Ed25519ReceiptSigner([otherKey], 'k1') };
});

describeReceiptSignerContract('HmacReceiptSigner', () => ({
  signer: new HmacReceiptSigner(new Map([['k1', 'secret-one']]), 'k1'),
  other: new HmacReceiptSigner(new Map([['k1', 'secret-two']]), 'k1'),
}));

describe('key rotation', () => {
  it('Ed25519: tokens signed with the previous key still verify after rotating', () => {
    const k1 = ed25519Key('k1');
    const k2 = ed25519Key('k2');
    const before = new Ed25519ReceiptSigner([k1], 'k1').sign(sampleClaims);
    const rotated = new Ed25519ReceiptSigner([k2, { keyId: 'k1', publicKeyPem: k1.publicKeyPem }], 'k2');
    expect(rotated.verify(before).ok).toBe(true);
    expect(rotated.verify(rotated.sign(sampleClaims)).ok).toBe(true);
  });

  it('rejects tokens from a key that is no longer configured', () => {
    const old = new Ed25519ReceiptSigner([ed25519Key('k0')], 'k0').sign(sampleClaims);
    expect(new Ed25519ReceiptSigner([ed25519Key('k1')], 'k1').verify(old)).toEqual({
      ok: false,
      error: 'unknown-key',
    });
    const hmacOld = new HmacReceiptSigner(new Map([['k0', 's']]), 'k0').sign(sampleClaims);
    expect(new HmacReceiptSigner(new Map([['k1', 's']]), 'k1').verify(hmacOld)).toEqual({
      ok: false,
      error: 'unknown-key',
    });
  });

  it('refuses misconfiguration at startup', () => {
    const k1 = ed25519Key('k1');
    expect(() => new Ed25519ReceiptSigner([{ keyId: 'k1', publicKeyPem: k1.publicKeyPem }], 'k1')).toThrow(
      /no private key/,
    );
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 });
    expect(
      () =>
        new Ed25519ReceiptSigner(
          [
            {
              keyId: 'r',
              privateKeyPem: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
              publicKeyPem: rsa.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
            },
          ],
          'r',
        ),
    ).toThrow(/Ed25519/);
    expect(() => new HmacReceiptSigner(new Map(), 'k1')).toThrow(/Unknown active/);
  });
});
