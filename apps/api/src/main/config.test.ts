import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('runs locally with safe development defaults in fake mode', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({
      port: 3000,
      adapters: 'fake',
      databasePath: ':memory:',
      allowedOrigins: ['http://localhost:5173'],
      staffTokens: [
        { storeId: 'store-demo', token: 'demo-staff-token' },
        { storeId: 'store-katia', token: 'demo-staff-token-katia' },
      ],
    });
    expect(config.receiptSigning.kind).toBe('hmac');
  });

  it('seeds the demo catalog in fake mode, and elsewhere only when asked', () => {
    expect(loadConfig({}).seedDemoCatalog).toBe(true);
    expect(loadConfig({ SEED_DEMO_CATALOG: 'false' }).seedDemoCatalog).toBe(false);
    expect(loadConfig({ SEED_DEMO_CATALOG: 'true' }).seedDemoCatalog).toBe(true);
    expect(
      loadConfig({
        ADAPTERS: 'production',
        RECEIPT_HMAC_SECRET: 'x'.repeat(40),
        STAFF_TOKENS: 'store-demo:demo-staff-token',
        PEY_API_KEY: 'key',
        PEY_WEBHOOK_SECRET: 'whsec_x',
        SEED_DEMO_CATALOG: 'true',
      }).seedDemoCatalog,
    ).toBe(true);
  });

  it('reads PWA_DIST_PATH for single-origin deployments', () => {
    expect(loadConfig({}).pwaDistPath).toBeNull();
    expect(loadConfig({ PWA_DIST_PATH: 'apps/pwa/dist' }).pwaDistPath).toBe('apps/pwa/dist');
  });

  it('reads PORT, ADAPTERS, DATABASE_PATH and ALLOWED_ORIGINS', () => {
    const config = loadConfig({
      PORT: '8080',
      DATABASE_PATH: './data/al-tiro.db',
      ALLOWED_ORIGINS: 'https://altiro.app, https://staging.altiro.app',
    });
    expect(config.port).toBe(8080);
    expect(config.databasePath).toBe('./data/al-tiro.db');
    expect(config.allowedOrigins).toEqual(['https://altiro.app', 'https://staging.altiro.app']);
  });

  it.each(['-1', '70000', 'abc', '3.5'])('rejects invalid PORT %s', (port) => {
    expect(() => loadConfig({ PORT: port })).toThrow(/Invalid PORT/);
  });

  it('rejects unknown adapter modes', () => {
    expect(() => loadConfig({ ADAPTERS: 'mock' })).toThrow(/Invalid ADAPTERS/);
  });

  it('requires real secrets outside fake mode', () => {
    expect(() => loadConfig({ ADAPTERS: 'production' })).toThrow(/RECEIPT_HMAC_SECRET is required/);
    expect(() => loadConfig({ ADAPTERS: 'production', RECEIPT_HMAC_SECRET: 'x'.repeat(40) })).toThrow(
      /STAFF_TOKENS is required/,
    );
    expect(() => loadConfig({ RECEIPT_HMAC_SECRET: 'short' })).toThrow(/at least 32/);
  });

  it('parses staff tokens and rejects weak or malformed ones', () => {
    expect(loadConfig({ STAFF_TOKENS: 'a:token-aaaaaaaa, b:token-bbbbbbbb' }).staffTokens).toEqual([
      { storeId: 'a', token: 'token-aaaaaaaa' },
      { storeId: 'b', token: 'token-bbbbbbbb' },
    ]);
    expect(() => loadConfig({ STAFF_TOKENS: 'a:short' })).toThrow(/Invalid STAFF_TOKENS/);
    expect(() => loadConfig({ STAFF_TOKENS: 'no-separator' })).toThrow(/Invalid STAFF_TOKENS/);
  });

  it('prefers an Ed25519 key, unescaping PEM newlines, with previous public keys for rotation', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const escaped = (pem: string) => pem.replace(/\n/g, '\\n');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const config = loadConfig({
      RECEIPT_KEY_ID: 'k2',
      RECEIPT_ED25519_PRIVATE_KEY: escaped(privatePem),
      RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS: `k1=${escaped(publicPem)}`,
    });
    expect(config.receiptSigning).toEqual({
      kind: 'ed25519',
      keyId: 'k2',
      privateKeyPem: privatePem,
      previousPublicKeys: [{ keyId: 'k1', publicKeyPem: publicPem }],
    });
    expect(() =>
      loadConfig({
        RECEIPT_ED25519_PRIVATE_KEY: escaped(privatePem),
        RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS: 'nokey',
      }),
    ).toThrow(/PREVIOUS_PUBLIC_KEYS/);
  });
});
