import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIG_SCHEMA, CONFIG_VARIABLE_NAMES, ENV_VARIABLES, loadConfig } from './config.js';
import { renderEnvExample, renderOperationsTable, replaceEnvDocsBlock } from './env-docs.js';

describe('loadConfig', () => {
  it('runs locally with safe development defaults in fake mode', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({
      port: 3000,
      adapters: 'fake',
      databasePath: ':memory:',
      allowedOrigins: ['http://localhost:5173'],
    });
    expect(config.receiptSigning.kind).toBe('hmac');
  });

  /** A production deployment's required environment, so a test varies only what it is about. */
  const productionEnv = (): NodeJS.ProcessEnv => ({
    ADAPTERS: 'production',
    RECEIPT_HMAC_SECRET: 'x'.repeat(40),
    PEY_API_KEY: 'key',
    PEY_WEBHOOK_SECRET: 'whsec_x',
    SECRETS_MASTER_KEY: Buffer.alloc(32, 1).toString('base64'),
  });

  it('is the debug environment in fake mode and production elsewhere unless it opts in (ADR-0021)', () => {
    expect(loadConfig({}).appEnv).toBe('debug');
    expect(loadConfig(productionEnv()).appEnv).toBe('production');
    // The public demo runs the production adapters and still owns demonstration data: explicit.
    expect(loadConfig({ ...productionEnv(), APP_ENV: 'debug' }).appEnv).toBe('debug');
    // A fake deployment can be labelled production too (CI or a hardening probe): no demo seeds.
    expect(loadConfig({ ADAPTERS: 'fake', APP_ENV: 'production' }).appEnv).toBe('production');
    expect(() => loadConfig({ ...productionEnv(), APP_ENV: 'staging' })).toThrow(/Invalid APP_ENV/);
  });

  it('seeds the demo catalog only in the debug environment', () => {
    expect(loadConfig({}).seedDemoCatalog).toBe(true);
    expect(loadConfig({ SEED_DEMO_CATALOG: 'false' }).seedDemoCatalog).toBe(false);
    expect(loadConfig({ SEED_DEMO_CATALOG: 'true' }).seedDemoCatalog).toBe(true);
    // Defaults follow the environment, and an explicit opt-in in production fails loudly.
    expect(loadConfig({ ADAPTERS: 'fake', APP_ENV: 'production' }).seedDemoCatalog).toBe(false);
    expect(() => loadConfig({ ...productionEnv(), SEED_DEMO_CATALOG: 'true' })).toThrow(/APP_ENV=debug/);
    expect(
      loadConfig({ ...productionEnv(), APP_ENV: 'debug', SEED_DEMO_CATALOG: 'true' }).seedDemoCatalog,
    ).toBe(true);
  });

  it('seeds demonstration sales and the demo accounts only in the debug environment', () => {
    // Off by default everywhere: the seed is opt-in, unlike the demo catalog.
    expect(loadConfig({}).seedDemoSales).toBe(false);
    expect(loadConfig({ SEED_DEMO_SALES: 'false' }).seedDemoSales).toBe(false);
    expect(loadConfig({ SEED_DEMO_SALES: 'true' }).seedDemoSales).toBe(true);
    expect(() => loadConfig({ ...productionEnv(), SEED_DEMO_SALES: 'true' })).toThrow(/APP_ENV=debug/);
    expect(loadConfig({ ...productionEnv(), APP_ENV: 'debug', SEED_DEMO_SALES: 'true' }).seedDemoSales).toBe(
      true,
    );
  });

  it("reports the deployed commit for /health, from BUILD_SHA or Render's own variable", () => {
    expect(loadConfig({}).build).toBe('unknown');
    expect(loadConfig({ BUILD_SHA: ' deadbeef1 ' }).build).toBe('deadbeef1');
    // Render injects RENDER_GIT_COMMIT on every deploy; BUILD_SHA overrides it for other runners.
    expect(loadConfig({ RENDER_GIT_COMMIT: 'feedface2' }).build).toBe('feedface2');
    expect(loadConfig({ BUILD_SHA: 'explicit3', RENDER_GIT_COMMIT: 'render4' }).build).toBe('explicit3');
  });

  it('reads PWA_DIST_PATH for single-origin deployments', () => {
    expect(loadConfig({}).pwaDistPath).toBeNull();
    expect(loadConfig({ PWA_DIST_PATH: 'apps/pwa/dist' }).pwaDistPath).toBe('apps/pwa/dist');
  });

  it('reads an optional, public Google client id for ID-token verification', () => {
    expect(loadConfig({}).googleClientId).toBeNull();
    expect(loadConfig({ GOOGLE_CLIENT_ID: '   ' }).googleClientId).toBeNull();
    expect(loadConfig({ GOOGLE_CLIENT_ID: ' 123.apps.googleusercontent.com ' }).googleClientId).toBe(
      '123.apps.googleusercontent.com',
    );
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

  it('reads the webhook secret overlap window from the environment, 24 h by default', () => {
    expect(loadConfig({}).webhookSecretOverlapMs).toBe(24 * 60 * 60 * 1_000);
    expect(loadConfig({ WEBHOOK_SECRET_OVERLAP_MS: '3600000' }).webhookSecretOverlapMs).toBe(3_600_000);
    // 0 is allowed: it disables the overlap, rejecting retired secrets immediately.
    expect(loadConfig({ WEBHOOK_SECRET_OVERLAP_MS: '0' }).webhookSecretOverlapMs).toBe(0);
    for (const invalid of ['-1', 'abc', '3.5']) {
      expect(() => loadConfig({ WEBHOOK_SECRET_OVERLAP_MS: invalid })).toThrow(/WEBHOOK_SECRET_OVERLAP_MS/);
    }
  });

  it('reads the long-suspension alert threshold, 24 h by default and 0 disables it', () => {
    expect(loadConfig({}).suspendedAlertAfterMs).toBe(24 * 60 * 60 * 1_000);
    expect(loadConfig({ SUSPENDED_ALERT_AFTER_MS: '3600000' }).suspendedAlertAfterMs).toBe(3_600_000);
    // 0 disables the alert and is not the same as "alert immediately".
    expect(loadConfig({ SUSPENDED_ALERT_AFTER_MS: '0' }).suspendedAlertAfterMs).toBe(0);
    for (const invalid of ['-1', 'abc', '3.5']) {
      expect(() => loadConfig({ SUSPENDED_ALERT_AFTER_MS: invalid })).toThrow(/SUSPENDED_ALERT_AFTER_MS/);
    }
  });

  it('uses the rate-limit policy by default and lets the environment raise one limit', () => {
    const defaults = loadConfig({}).authThrottle;
    expect(defaults.merchantSignInEmail.limit).toBe(5);
    expect(defaults.googleSignInIp.limit).toBe(20);
    // The window is policy and is never taken from the environment.
    expect(defaults.merchantSignUpIp.windowMs).toBe(60 * 60_000);

    const raised = loadConfig({
      AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX: '9',
      AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX: '1000',
      AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX: '50',
    }).authThrottle;
    expect(raised.merchantSignInEmail.limit).toBe(9);
    expect(raised.merchantSignUpIp.limit).toBe(1000);
    expect(raised.googleSignInIp.limit).toBe(50);
    expect(raised.merchantSignUpIp.windowMs).toBe(60 * 60_000);

    for (const invalid of ['0', '-1', 'abc', '3.5']) {
      expect(() => loadConfig({ AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX: invalid })).toThrow(
        /AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX/,
      );
      expect(() => loadConfig({ AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX: invalid })).toThrow(
        /AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX/,
      );
    }
  });

  it('lets only the team store charge real money unless LIVE_PAYMENT_STORES says otherwise (#31)', () => {
    expect(loadConfig({}).livePaymentStores).toEqual(['store-katia']);
    expect(loadConfig({ LIVE_PAYMENT_STORES: ' store-katia, store-2 ' }).livePaymentStores).toEqual([
      'store-katia',
      'store-2',
    ]);
    expect(loadConfig({ LIVE_PAYMENT_STORES: '*' }).livePaymentStores).toBe('all');
    expect(() => loadConfig({ LIVE_PAYMENT_STORES: 'store katia' })).toThrow(/LIVE_PAYMENT_STORES/);
    // An empty list would silently mean "nobody charges": refuse it at boot.
    expect(() => loadConfig({ LIVE_PAYMENT_STORES: ',' })).toThrow(/LIVE_PAYMENT_STORES lists no store id/);
    expect(() => loadConfig({ LIVE_PAYMENT_STORES: ' , , ' })).toThrow(/LIVE_PAYMENT_STORES/);
  });

  it('rejects unknown adapter modes', () => {
    expect(() => loadConfig({ ADAPTERS: 'mock' })).toThrow(/Invalid ADAPTERS/);
  });

  it('requires real secrets outside fake mode', () => {
    const master = Buffer.alloc(32, 1).toString('base64');
    expect(() => loadConfig({ ADAPTERS: 'production', SECRETS_MASTER_KEY: master })).toThrow(
      /RECEIPT_HMAC_SECRET is required/,
    );
    expect(() =>
      loadConfig({ ADAPTERS: 'production', SECRETS_MASTER_KEY: master, RECEIPT_HMAC_SECRET: 'x'.repeat(40) }),
    ).toThrow(/PEY_API_KEY is required/);
    expect(() => loadConfig({ RECEIPT_HMAC_SECRET: 'short' })).toThrow(/at least 32/);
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

  // HACKATHON(#31): remove after Hackatón México 2026
  describe('simulated provider webhook secret', () => {
    const production = {
      ADAPTERS: 'production',
      RECEIPT_HMAC_SECRET: 'x'.repeat(40),
      PEY_API_KEY: 'key',
      PEY_WEBHOOK_SECRET: 'whsec_x',
      SECRETS_MASTER_KEY: randomBytes(32).toString('base64'),
    };

    it('keeps the published development default only with the fake adapters', () => {
      expect(loadConfig({}).fakeWebhookSecret).toBe('dev-only-webhook-secret');
    });

    it('is random per boot outside the fake adapters, so a published value cannot forge a paid event', () => {
      const first = loadConfig(production).fakeWebhookSecret;
      const second = loadConfig(production).fakeWebhookSecret;
      expect(first).not.toBe('dev-only-webhook-secret');
      expect(first).toMatch(/^[0-9a-f]{64}$/);
      expect(second).not.toBe(first);
    });

    it('honours an explicit value in any mode', () => {
      expect(loadConfig({ ...production, FAKE_WEBHOOK_SECRET: 'explicit' }).fakeWebhookSecret).toBe(
        'explicit',
      );
    });
  });

  describe('secrets master key', () => {
    const k1 = randomBytes(32);
    const k0 = randomBytes(32);
    const production = {
      ADAPTERS: 'production',
      RECEIPT_HMAC_SECRET: 'x'.repeat(40),
      PEY_API_KEY: 'key',
      PEY_WEBHOOK_SECRET: 'whsec_x',
    };

    it('is optional in fake and sandbox mode', () => {
      expect(loadConfig({}).secrets).toBeNull();
      expect(loadConfig({ SECRETS_MASTER_KEY_ID: 'k1', SECRETS_MASTER_KEY: '  ' }).secrets).toBeNull();
      // Sandbox is a staging/test deployment: like fake, it keeps working without the key.
      expect(loadConfig({ ...production, ADAPTERS: 'sandbox' }).secrets).toBeNull();
    });

    it('fails boot in production without a durable merchant secret store (#177)', () => {
      // A production deploy without the key would silently lose every merchant credential on the
      // next restart while the store record still says "connected".
      expect(() => loadConfig(production)).toThrow(/SECRETS_MASTER_KEY is required when ADAPTERS=production/);
      // The message names the variable and points at the operations runbook.
      expect(() => loadConfig(production)).toThrow(/docs\/OPERATIONS\.md/);
      // With a valid key production boots and wires the encrypted store.
      expect(
        loadConfig({ ...production, SECRETS_MASTER_KEY: k1.toString('base64') }).secrets?.activeKey,
      ).toEqual({
        id: 'k1',
        key: k1,
      });
    });

    it('reads the active key, its id (default k1) and previous keys', () => {
      expect(loadConfig({ SECRETS_MASTER_KEY: k1.toString('base64') }).secrets).toEqual({
        activeKey: { id: 'k1', key: k1 },
        previousKeys: [],
      });
      const config = loadConfig({
        ...production,
        SECRETS_MASTER_KEY: ` ${k1.toString('base64')} `,
        SECRETS_MASTER_KEY_ID: 'k2',
        SECRETS_PREVIOUS_MASTER_KEYS: `k1=${k0.toString('base64')}; k0=${randomBytes(32).toString('base64')}`,
      });
      expect(config.secrets?.activeKey).toEqual({ id: 'k2', key: k1 });
      expect(config.secrets?.previousKeys.map((k) => k.id)).toEqual(['k1', 'k0']);
      expect(config.secrets?.previousKeys[0]?.key).toEqual(k0);
    });

    it.each([
      ['not base64', 'not base64!!'],
      ['too short', randomBytes(16).toString('base64')],
      ['too long', randomBytes(48).toString('base64')],
      ['base64url alphabet', Buffer.from(new Uint8Array(32).fill(0xfb)).toString('base64url')],
      ['missing padding', k1.toString('base64').replace(/=+$/, '')],
    ])('fails boot with a clear message when the key is malformed (%s)', (_case, value) => {
      expect(() => loadConfig({ SECRETS_MASTER_KEY: value })).toThrow(
        /SECRETS_MASTER_KEY must be 32 bytes encoded as base64/,
      );
    });

    it('never echoes a key in its error messages', () => {
      const almost = randomBytes(31).toString('base64');
      expect(() => loadConfig({ SECRETS_MASTER_KEY: almost })).toThrow(
        expect.objectContaining({ message: expect.not.stringContaining(almost) as string }),
      );
    });

    it('rejects bad ids, bad previous entries and duplicate ids', () => {
      const key = k1.toString('base64');
      expect(() => loadConfig({ SECRETS_MASTER_KEY: key, SECRETS_MASTER_KEY_ID: 'bad id' })).toThrow(
        /SECRETS_MASTER_KEY_ID/,
      );
      expect(() => loadConfig({ SECRETS_MASTER_KEY: key, SECRETS_PREVIOUS_MASTER_KEYS: 'nokey' })).toThrow(
        /SECRETS_PREVIOUS_MASTER_KEYS entry/,
      );
      expect(() => loadConfig({ SECRETS_MASTER_KEY: key, SECRETS_PREVIOUS_MASTER_KEYS: 'k0=short' })).toThrow(
        /SECRETS_PREVIOUS_MASTER_KEYS \(k0\) must be 32 bytes/,
      );
      expect(() =>
        loadConfig({ SECRETS_MASTER_KEY: key, SECRETS_PREVIOUS_MASTER_KEYS: `k1=${k0.toString('base64')}` }),
      ).toThrow(/Duplicate secrets master key id "k1"/);
      expect(() => loadConfig({ SECRETS_PREVIOUS_MASTER_KEYS: `k0=${key}` })).toThrow(
        /SECRETS_PREVIOUS_MASTER_KEYS requires SECRETS_MASTER_KEY/,
      );
    });
  });

  it('wires no invoicing provider unless asked, and the fake one only in fake mode', () => {
    expect(loadConfig({}).invoicingProvider).toBe('off');
    expect(loadConfig({ INVOICING_PROVIDER: 'fake' }).invoicingProvider).toBe('fake');
    expect(() => loadConfig({ INVOICING_PROVIDER: 'sat' })).toThrow(/INVOICING_PROVIDER/);
    expect(() =>
      loadConfig({
        ADAPTERS: 'production',
        RECEIPT_HMAC_SECRET: 'x'.repeat(40),
        PEY_API_KEY: 'key',
        PEY_WEBHOOK_SECRET: 'whsec_x',
        SECRETS_MASTER_KEY: Buffer.alloc(32, 1).toString('base64'),
        INVOICING_PROVIDER: 'fake',
      }),
    ).toThrow(/only allowed with ADAPTERS=fake/);
  });

  it('reads operator reviewer accounts from configuration, in any APP_ENV (#291)', () => {
    // Unset: only the demonstration accounts (when seeded) can verify receipts.
    expect(loadConfig({}).operatorReviewers).toEqual([]);
    expect(loadConfig({}).operatorReviewerPassword).toBe('');

    const config = loadConfig({
      OPERATOR_REVIEWERS: ' store-katia=caja.katia@al-tiro.mx , store-demo = Revisor.Extra@Al-Tiro.mx ',
      OPERATOR_REVIEWER_PASSWORD: 'contrasena-de-la-caja',
    });
    // Emails are normalised like the sign-up form's, so the stored account and the configured
    // value are the same key.
    expect(config.operatorReviewers).toEqual([
      { storeId: 'store-katia', email: 'caja.katia@al-tiro.mx' },
      { storeId: 'store-demo', email: 'revisor.extra@al-tiro.mx' },
    ]);

    // These are operator-provisioned accounts, not demonstration data: a production tenant
    // deployment may use them too (ADR-0021 allows no demo seed there).
    expect(
      loadConfig({
        ...productionEnv(),
        OPERATOR_REVIEWERS: 'store-katia=caja@example.com',
        OPERATOR_REVIEWER_PASSWORD: 'x'.repeat(10),
      }).operatorReviewers,
    ).toEqual([{ storeId: 'store-katia', email: 'caja@example.com' }]);
  });

  it('fails the boot when OPERATOR_REVIEWERS lacks a password or a pair is invalid (#291)', () => {
    // The password is required with the list; the sign-up minimum applies to it.
    expect(() => loadConfig({ OPERATOR_REVIEWERS: 'store-katia=caja@example.com' })).toThrow(
      /OPERATOR_REVIEWER_PASSWORD is required when OPERATOR_REVIEWERS is set/,
    );
    expect(() =>
      loadConfig({ OPERATOR_REVIEWERS: 'store-katia=caja@example.com', OPERATOR_REVIEWER_PASSWORD: 'corta' }),
    ).toThrow(/OPERATOR_REVIEWER_PASSWORD must be at least 10 characters/);

    // Every pair is `storeId=email` with a valid store id and a valid email.
    for (const invalid of [
      'store-katia',
      'store-katia=',
      '=caja@example.com',
      'store katia=caja@example.com',
      'store-katia=no-es-un-correo',
      'store-katia=caja@example.com;store-demo=otra@example.com',
    ]) {
      expect(() =>
        loadConfig({ OPERATOR_REVIEWERS: invalid, OPERATOR_REVIEWER_PASSWORD: 'contrasena-de-la-caja' }),
      ).toThrow(/OPERATOR_REVIEWERS/);
    }
    // A list of only separators would silently provision nobody.
    expect(() =>
      loadConfig({ OPERATOR_REVIEWERS: ' , ', OPERATOR_REVIEWER_PASSWORD: 'contrasena-de-la-caja' }),
    ).toThrow(/OPERATOR_REVIEWERS lists no store/);
  });

  it('never echoes OPERATOR_REVIEWER_PASSWORD in a boot error (#291)', () => {
    const password = 'contrasena-que-no-debe-salir';
    expect(() =>
      loadConfig({ OPERATOR_REVIEWERS: 'store-katia=no-es-un-correo', OPERATOR_REVIEWER_PASSWORD: password }),
    ).toThrow(expect.objectContaining({ message: expect.not.stringContaining(password) as string }));
  });

  it('reads operator seller accounts from configuration, in any APP_ENV (#332)', () => {
    // Unset: the fixture stores keep no owner and no seller login exists.
    expect(loadConfig({}).operatorSellers).toEqual([]);
    expect(loadConfig({}).operatorSellerPassword).toBe('');

    const config = loadConfig({
      OPERATOR_SELLERS: ' store-katia=Katia@Al-Tiro.mx , store-demo = Vendedor.Extra@Al-Tiro.mx ',
      OPERATOR_SELLER_PASSWORD: 'contrasena-de-la-duena',
    });
    // Emails are normalised like the sign-up form's, so the stored account and the configured
    // value are the same key.
    expect(config.operatorSellers).toEqual([
      { storeId: 'store-katia', email: 'katia@al-tiro.mx' },
      { storeId: 'store-demo', email: 'vendedor.extra@al-tiro.mx' },
    ]);

    // Operator accounts are not demonstration data: a production tenant deployment may use
    // them too (ADR-0021 allows no demo seed there).
    expect(
      loadConfig({
        ...productionEnv(),
        OPERATOR_SELLERS: 'store-katia=katia@example.com',
        OPERATOR_SELLER_PASSWORD: 'x'.repeat(10),
      }).operatorSellers,
    ).toEqual([{ storeId: 'store-katia', email: 'katia@example.com' }]);
  });

  it('fails the boot when OPERATOR_SELLERS lacks a password or a pair is invalid (#332)', () => {
    // The password is required with the list; the sign-up minimum applies to it.
    expect(() => loadConfig({ OPERATOR_SELLERS: 'store-katia=katia@example.com' })).toThrow(
      /OPERATOR_SELLER_PASSWORD is required when OPERATOR_SELLERS is set/,
    );
    expect(() =>
      loadConfig({ OPERATOR_SELLERS: 'store-katia=katia@example.com', OPERATOR_SELLER_PASSWORD: 'corta' }),
    ).toThrow(/OPERATOR_SELLER_PASSWORD must be at least 10 characters/);

    // Every pair is `storeId=email` with a valid store id and a valid email.
    for (const invalid of [
      'store-katia',
      'store-katia=',
      '=katia@example.com',
      'store katia=katia@example.com',
      'store-katia=no-es-un-correo',
      'store-katia=katia@example.com;store-demo=otra@example.com',
    ]) {
      expect(() =>
        loadConfig({ OPERATOR_SELLERS: invalid, OPERATOR_SELLER_PASSWORD: 'contrasena-de-la-duena' }),
      ).toThrow(/OPERATOR_SELLERS/);
    }
    // A list of only separators would silently provision nobody.
    expect(() =>
      loadConfig({ OPERATOR_SELLERS: ' , ', OPERATOR_SELLER_PASSWORD: 'contrasena-de-la-duena' }),
    ).toThrow(/OPERATOR_SELLERS lists no store/);
  });

  it('never echoes OPERATOR_SELLER_PASSWORD in a boot error (#332)', () => {
    const password = 'contrasena-que-no-debe-salir';
    expect(() =>
      loadConfig({ OPERATOR_SELLERS: 'store-katia=no-es-un-correo', OPERATOR_SELLER_PASSWORD: password }),
    ).toThrow(expect.objectContaining({ message: expect.not.stringContaining(password) as string }));
  });
});

describe('configuration schema (#193)', () => {
  const source = readFileSync(new URL('./config.ts', import.meta.url), 'utf8');

  it('is the only place that reads the environment: no hand-written process.env access remains', () => {
    // The single read is the default argument of loadConfig; everything else goes through the
    // schema, so adding a variable cannot bypass validation.
    expect(source.match(/process\.env/g) ?? []).toHaveLength(1);
    expect(source).toContain('env: NodeJS.ProcessEnv = process.env');
    // No `env['NAME']` reads either: unknown variables fail the schema instead of being ignored.
    expect(source).not.toMatch(/env\[/);
  });

  it('validates exactly the variables the docs and the drift test know about', () => {
    const shape = (CONFIG_SCHEMA as unknown as { def: { shape: Record<string, unknown> } }).def.shape;
    expect(Object.keys(shape).sort()).toEqual([...CONFIG_VARIABLE_NAMES].sort());
    expect(
      ENV_VARIABLES.filter((variable) => variable.consumer !== 'pwa')
        .map((variable) => variable.name)
        .sort(),
    ).toEqual([...CONFIG_VARIABLE_NAMES].sort());
  });

  it('keeps receipts at least as long as the dashboard window and rejects a shorter one (#105)', () => {
    expect(loadConfig({}).retention).toEqual({
      sessionCartHours: 24,
      unpaidCheckoutDays: 7,
      receiptDays: 366,
    });
    expect(loadConfig({ RETENTION_RECEIPT_DAYS: '400' }).retention.receiptDays).toBe(400);
    expect(() => loadConfig({ RETENTION_RECEIPT_DAYS: '365' })).toThrow(/Invalid RETENTION_RECEIPT_DAYS/);
  });

  it('keeps the exit-check evidence for 90 days by default and rejects an impossible window (#85)', () => {
    expect(loadConfig({}).auditEvidenceRetentionDays).toBe(90);
    expect(loadConfig({ AUDIT_EVIDENCE_RETENTION_DAYS: '30' }).auditEvidenceRetentionDays).toBe(30);
    for (const value of ['0', '-1', 'abc', '3651']) {
      expect(() => loadConfig({ AUDIT_EVIDENCE_RETENTION_DAYS: value })).toThrow(
        /Invalid AUDIT_EVIDENCE_RETENTION_DAYS/,
      );
    }
  });

  it('names the variable and expected shape without echoing a secret', () => {
    expect(() => loadConfig({ PORT: 'not-a-port' })).toThrow(/Invalid PORT: expected an integer/);
    expect(() => loadConfig({ ADAPTERS: 'mock' })).toThrow(/Invalid ADAPTERS: .*Expected one of/);
    const secret = 'super-secret-but-not-base64';
    expect(() => loadConfig({ SECRETS_MASTER_KEY: secret })).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining(secret) as string,
      }),
    );
  });
});

describe('generated environment docs (#193)', () => {
  const root = new URL('../../../../', import.meta.url);
  const envExample = renderEnvExample();
  const operations = readFileSync(new URL('docs/OPERATIONS.md', root), 'utf8');
  const operationsTable = renderOperationsTable();

  it('documents every variable in .env.example and in the operations table', () => {
    for (const variable of ENV_VARIABLES) expect(envExample).toContain(`${variable.name}=`);
    for (const variable of ENV_VARIABLES.filter((entry) => entry.consumer !== 'pwa')) {
      expect(operationsTable).toContain(`\`${variable.name}\``);
    }
  });

  it('keeps the committed files in sync with the schema (CI runs the same check)', () => {
    expect(readFileSync(new URL('.env.example', root), 'utf8')).toBe(envExample);
    expect(replaceEnvDocsBlock(operations, operationsTable)).toBe(operations);
  });
});
