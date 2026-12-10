import { randomBytes } from 'node:crypto';
import { MIN_MERCHANT_PASSWORD_LENGTH } from '@al-tiro/contracts';
import {
  Money,
  WEBHOOK_SECRET_OVERLAP_MS,
  isValidMerchantEmail,
  isValidPaymentAccountId,
  normalizeMerchantEmail,
  storeId,
  type StoreId,
} from '@al-tiro/domain';
import * as z from 'zod/mini';
import { AUDIT_EVIDENCE_RETENTION_DAYS } from '../application/services/audit-window.js';
import { AUTH_THROTTLE_LIMITS, type AuthThrottleLimits } from '../application/services/auth-throttle.js';
import {
  RETENTION_RECEIPT_DAYS,
  RETENTION_SESSION_CART_HOURS,
  RETENTION_UNPAID_CHECKOUT_DAYS,
  type RetentionWindows,
} from '../application/services/retention-policy.js';
import type { ReviewerProvision } from '../application/use-cases/merchant/provision-reviewers.js';

/** Which adapter family the composition root wires. See docs/ARCHITECTURE.md. */
export const ADAPTER_MODES = ['fake', 'sandbox', 'production'] as const;
export type AdapterMode = (typeof ADAPTER_MODES)[number];

/**
 * What the deployment is for (ADR-0021). `debug` is the demonstration/development environment:
 * the only one that seeds demo stores, the demo catalog, demonstration sales and the published
 * demo accounts. A production tenant deployment is `production` and can never seed them, even by
 * turning a flag on by mistake. Default: `debug` with the fake adapters (local dev and tests),
 * `production` everywhere else, so a real deployment is safe unless it opts in.
 */
export const APP_ENVS = ['debug', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export type ReceiptSigningConfig =
  | {
      readonly kind: 'ed25519';
      readonly keyId: string;
      readonly privateKeyPem: string;
      /** Public keys of previous signing keys, still accepted while their receipts are live. */
      readonly previousPublicKeys: readonly { keyId: string; publicKeyPem: string }[];
    }
  | { readonly kind: 'hmac'; readonly keyId: string; readonly secret: string };

export interface PeyConfig {
  /** The merchant's own API key (one per store; v1 wires a single account). */
  readonly apiKey: string;
  /** `https://api.pey.mx`; pey has no test environment yet. */
  readonly baseUrl: string;
  /** `whsec_…` secret the key's webhook signs with. */
  readonly webhookSecret: string;
  /**
   * The key's id at pey (`apiKeyId` on every webhook; not a secret). Lets deliveries find the
   * real demonstration store whatever URL the key's webhook points at. `null` when unset: the
   * store in the webhook URL decides, as before.
   */
  readonly apiKeyId: string | null;
}

/** A 256-bit master key for encrypting secrets at rest, and the id stored with each value. */
export interface SecretsMasterKey {
  readonly id: string;
  readonly key: Uint8Array;
}

export interface SecretsConfig {
  readonly activeKey: SecretsMasterKey;
  /** Retired keys, still accepted for decryption after a rotation. */
  readonly previousKeys: readonly SecretsMasterKey[];
}

export const INVOICING_PROVIDERS = ['off', 'fake'] as const;
export type InvoicingProvider = (typeof INVOICING_PROVIDERS)[number];

/** Default `SUSPENDED_ALERT_AFTER_MS`: a store suspended for a day needs a human to act (#115). */
export const DEFAULT_SUSPENDED_ALERT_AFTER_MS = 24 * 60 * 60 * 1_000;

const DEV_DEFAULTS = {
  receiptSecret: 'dev-only-receipt-secret-change-me-0123456789',
  webhookSecret: 'dev-only-webhook-secret',
} as const;

/** Default allowed origin for local development (the Vite PWA). */
const DEV_ALLOWED_ORIGINS = 'http://localhost:5173';
const PRODUCTION_PEY_BASE_URL = 'https://api.pey.mx';
const MASTER_KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const MASTER_KEY_HINT = '32 bytes encoded as base64 (generate one with: openssl rand -base64 32)';
const SEED_DEFAULT = 'default' as const;

/**
 * `APP_ENV` default (ADR-0021): fake adapters are the local development and test environment, so
 * they are `debug`; every other adapter family is a production deployment unless it says otherwise.
 * The public demonstration deployment sets `APP_ENV=debug` explicitly, because it runs the real
 * payment adapters while still owning demonstration stores and accounts.
 */
function resolveAppEnv(raw: string, dev: boolean): AppEnv {
  const value = raw.trim().toLowerCase();
  if (!value) return dev ? 'debug' : 'production';
  if (!(APP_ENVS as readonly string[]).includes(value)) {
    throw new Error(`Invalid APP_ENV: "${raw}". Expected one of: ${APP_ENVS.join(', ')}`);
  }
  return value as AppEnv;
}

/**
 * The one boot error for a production deploy without a durable merchant secret store (#177).
 * Exported so the composition root refuses the same way when it is handed a hand-built config.
 */
export const MISSING_PRODUCTION_SECRETS_MESSAGE =
  'SECRETS_MASTER_KEY is required when ADAPTERS=production: without it merchant pey credentials ' +
  'would only live in memory and be lost on the next restart while their stores still say ' +
  '"connected". Generate one with `openssl rand -base64 32`, set it in the deploy environment ' +
  'before deploying, and see docs/OPERATIONS.md (Merchant secrets).';

// ---------------------------------------------------------------------------------------------
// Schema. Every environment variable is validated by one field of this object; the typed
// `AppConfig` is the output of the schema pipeline. Adding a variable means adding it here (and
// to ENV_VARIABLES, which generates .env.example and the operations table).
// ---------------------------------------------------------------------------------------------

/** Optional string, trimmed; empty means "unset". */
const text = () =>
  z.pipe(
    z.optional(z.string()),
    z.transform((raw) => raw?.trim() ?? ''),
  );

/** Optional string, trimmed; empty means `null`. */
const optionalText = () =>
  z.pipe(
    z.optional(z.string()),
    z.transform((raw) => raw?.trim() || null),
  );

/** Integer environment value with a fallback; the error names the variable and its shape. */
const integer = (
  name: string,
  fallback: number,
  bounds: { readonly min: number; readonly max?: number; readonly expected: string },
) =>
  z.pipe(
    z.optional(z.string()),
    z.transform((raw) => {
      const value = raw?.trim();
      if (!value) return fallback;
      const parsed = Number(value);
      if (
        !Number.isInteger(parsed) ||
        parsed < bounds.min ||
        (bounds.max !== undefined && parsed > bounds.max)
      ) {
        throw new Error(`Invalid ${name}: expected ${bounds.expected}`);
      }
      return parsed;
    }),
  );

/** One-of enum with a fallback. */
const choice = <T extends string>(name: string, values: readonly T[], fallback: T) =>
  z.pipe(
    z.optional(z.string()),
    z.transform((raw) => {
      const value = raw?.trim() || fallback;
      if (!values.includes(value as T)) {
        throw new Error(`Invalid ${name}: "${value}". Expected one of: ${values.join(', ')}`);
      }
      return value as T;
    }),
  );

const yesNo = (name: string) =>
  z.pipe(
    z.optional(z.string()),
    z.transform((raw) => {
      const value = raw?.trim().toLowerCase();
      if (!value) return SEED_DEFAULT;
      if (value === 'true') return true;
      if (value === 'false') return false;
      throw new Error(`Invalid ${name}: expected true or false`);
    }),
  );

const baseUrl = () =>
  z.pipe(
    z.optional(z.string()),
    z.transform((raw) => {
      const value = raw?.trim() || PRODUCTION_PEY_BASE_URL;
      if (!value.startsWith('https://')) {
        throw new Error('Invalid PEY_API_BASE_URL: must use HTTPS');
      }
      return value.replace(/\/+$/, '');
    }),
  );

const peyKeyId = () =>
  z.pipe(
    z.optional(z.string()),
    z.transform((raw) => {
      const value = raw?.trim() || null;
      if (value !== null && !isValidPaymentAccountId(value)) {
        throw new Error(
          'Invalid PEY_API_KEY_ID: must be the key id pey sends as apiKeyId (letters, digits, _ or -)',
        );
      }
      return value;
    }),
  );

/** During the hackathon only the team's own store charges real money (#31). */
// HACKATHON(#31): remove after Hackatón México 2026
export const DEFAULT_LIVE_PAYMENT_STORES: readonly StoreId[] = [storeId('store-katia')];

const STORE_ID_SHAPE = /^[A-Za-z0-9_-]+$/;

/** `*` (every store may charge) or a comma-separated allowlist; unset keeps the hackathon default. */
const livePaymentStores = () =>
  z.pipe(
    z.optional(z.string()),
    z.transform((raw): readonly StoreId[] | 'all' => {
      const value = raw?.trim();
      if (!value) return DEFAULT_LIVE_PAYMENT_STORES;
      if (value === '*') return 'all';
      const ids = value
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      // `,` or ` , ` would otherwise mean "no store may charge", silently: say so at boot instead.
      if (ids.length === 0) {
        throw new Error(
          'LIVE_PAYMENT_STORES lists no store id: use "*", store ids separated by commas, or unset it',
        );
      }
      for (const id of ids) {
        if (!STORE_ID_SHAPE.test(id)) {
          throw new Error(
            `Invalid LIVE_PAYMENT_STORES: must be "*" or store ids separated by commas: "${id}"`,
          );
        }
      }
      return ids.map((id) => storeId(id));
    }),
  );

const RawConfigSchema = z.object({
  PORT: integer('PORT', 3000, {
    min: 0,
    max: 65_535,
    expected: 'an integer between 0 and 65535',
  }),
  ADAPTERS: choice('ADAPTERS', ADAPTER_MODES, 'fake'),
  APP_ENV: text(),
  BUILD_SHA: text(),
  RENDER_GIT_COMMIT: text(),
  DATABASE_PATH: text(),
  ALLOWED_ORIGINS: text(),
  RECEIPT_KEY_ID: text(),
  RECEIPT_ED25519_PRIVATE_KEY: text(),
  RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS: text(),
  RECEIPT_HMAC_SECRET: text(),
  FAKE_WEBHOOK_SECRET: text(),
  GOOGLE_CLIENT_ID: optionalText(),
  WEBHOOK_SECRET_OVERLAP_MS: integer('WEBHOOK_SECRET_OVERLAP_MS', WEBHOOK_SECRET_OVERLAP_MS, {
    min: 0,
    expected: 'a non-negative integer (milliseconds)',
  }),
  SUSPENDED_ALERT_AFTER_MS: integer('SUSPENDED_ALERT_AFTER_MS', DEFAULT_SUSPENDED_ALERT_AFTER_MS, {
    min: 0,
    expected: 'a non-negative integer (milliseconds)',
  }),
  AUDIT_EVIDENCE_RETENTION_DAYS: integer('AUDIT_EVIDENCE_RETENTION_DAYS', AUDIT_EVIDENCE_RETENTION_DAYS, {
    min: 1,
    max: 3650,
    expected: 'a positive integer of days between 1 and 3650',
  }),
  RETENTION_SESSION_CART_HOURS: integer('RETENTION_SESSION_CART_HOURS', RETENTION_SESSION_CART_HOURS, {
    min: 1,
    max: 8760,
    expected: 'a positive integer of hours between 1 and 8760',
  }),
  RETENTION_UNPAID_CHECKOUT_DAYS: integer('RETENTION_UNPAID_CHECKOUT_DAYS', RETENTION_UNPAID_CHECKOUT_DAYS, {
    min: 1,
    max: 3650,
    expected: 'a positive integer of days between 1 and 3650',
  }),
  RETENTION_RECEIPT_DAYS: integer('RETENTION_RECEIPT_DAYS', RETENTION_RECEIPT_DAYS, {
    // Never shorter than the largest metrics window (366 days): it would delete receipts the
    // dashboard can still request and silently truncate the numbers (#105).
    min: 366,
    max: 3650,
    expected: 'an integer of days between 366 and 3650',
  }),
  AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX: integer(
    'AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX',
    AUTH_THROTTLE_LIMITS.merchantSignInEmail.limit,
    { min: 1, expected: 'a positive integer (attempts)' },
  ),
  AUTH_THROTTLE_MERCHANT_SIGN_IN_IP_MAX: integer(
    'AUTH_THROTTLE_MERCHANT_SIGN_IN_IP_MAX',
    AUTH_THROTTLE_LIMITS.merchantSignInIp.limit,
    { min: 1, expected: 'a positive integer (attempts)' },
  ),
  AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX: integer(
    'AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX',
    AUTH_THROTTLE_LIMITS.googleSignInIp.limit,
    { min: 1, expected: 'a positive integer (attempts)' },
  ),
  AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX: integer(
    'AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX',
    AUTH_THROTTLE_LIMITS.merchantSignUpIp.limit,
    { min: 1, expected: 'a positive integer (attempts)' },
  ),
  AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX: integer(
    'AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX',
    AUTH_THROTTLE_LIMITS.shopperSessionBurst.limit,
    { min: 1, expected: 'a positive integer (attempts)' },
  ),
  AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX: integer(
    'AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX',
    AUTH_THROTTLE_LIMITS.shopperSessionHourly.limit,
    { min: 1, expected: 'a positive integer (attempts)' },
  ),
  SEED_DEMO_CATALOG: yesNo('SEED_DEMO_CATALOG'),
  SEED_DEMO_SALES: yesNo('SEED_DEMO_SALES'),
  DEMO_DISCOUNT: yesNo('DEMO_DISCOUNT'),
  DEMO_DISCOUNT_CHARGE: text(),
  OPERATOR_REVIEWERS: text(),
  OPERATOR_REVIEWER_PASSWORD: text(),
  PWA_DIST_PATH: optionalText(),
  PEY_API_KEY: text(),
  PEY_API_BASE_URL: baseUrl(),
  PEY_WEBHOOK_SECRET: text(),
  PEY_API_KEY_ID: peyKeyId(),
  INVOICING_PROVIDER: choice('INVOICING_PROVIDER', INVOICING_PROVIDERS, 'off'),
  LIVE_PAYMENT_STORES: livePaymentStores(),
  SECRETS_MASTER_KEY: text(),
  SECRETS_MASTER_KEY_ID: text(),
  SECRETS_PREVIOUS_MASTER_KEYS: text(),
});

/** The raw environment schema, exported so tests and the docs generator cannot drift from it. */
export const CONFIG_SCHEMA = RawConfigSchema;

/** The environment variables the API config reads. Kept next to the schema for the drift test. */
export const CONFIG_VARIABLE_NAMES: readonly string[] = [
  'PORT',
  'ADAPTERS',
  'APP_ENV',
  'BUILD_SHA',
  'RENDER_GIT_COMMIT',
  'DATABASE_PATH',
  'ALLOWED_ORIGINS',
  'RECEIPT_KEY_ID',
  'RECEIPT_ED25519_PRIVATE_KEY',
  'RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS',
  'RECEIPT_HMAC_SECRET',
  'FAKE_WEBHOOK_SECRET',
  'GOOGLE_CLIENT_ID',
  'WEBHOOK_SECRET_OVERLAP_MS',
  'SUSPENDED_ALERT_AFTER_MS',
  'AUDIT_EVIDENCE_RETENTION_DAYS',
  'RETENTION_SESSION_CART_HOURS',
  'RETENTION_UNPAID_CHECKOUT_DAYS',
  'RETENTION_RECEIPT_DAYS',
  'AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX',
  'AUTH_THROTTLE_MERCHANT_SIGN_IN_IP_MAX',
  'AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX',
  'AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX',
  'AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX',
  'AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX',
  'SEED_DEMO_CATALOG',
  'SEED_DEMO_SALES',
  'DEMO_DISCOUNT',
  'DEMO_DISCOUNT_CHARGE',
  'OPERATOR_REVIEWERS',
  'OPERATOR_REVIEWER_PASSWORD',
  'PWA_DIST_PATH',
  'PEY_API_KEY',
  'PEY_API_BASE_URL',
  'PEY_WEBHOOK_SECRET',
  'PEY_API_KEY_ID',
  'INVOICING_PROVIDER',
  'LIVE_PAYMENT_STORES',
  'SECRETS_MASTER_KEY',
  'SECRETS_MASTER_KEY_ID',
  'SECRETS_PREVIOUS_MASTER_KEYS',
];

type RawConfig = z.infer<typeof RawConfigSchema>;

/** The typed configuration the composition root consumes; `AppConfig` is the schema output. */
interface Config {
  readonly port: number;
  readonly adapters: AdapterMode;
  /** The deployment's purpose (ADR-0021): only `debug` seeds demonstration data and accounts. */
  readonly appEnv: AppEnv;
  readonly build: string;
  readonly databasePath: string;
  readonly allowedOrigins: readonly string[];
  readonly receiptSigning: ReceiptSigningConfig;
  readonly fakeWebhookSecret: string;
  readonly googleClientId: string | null;
  readonly seedDemoCatalog: boolean;
  /**
   * Loads the deterministic demonstration week of sales, receipts and exit checks into the seeded
   * fictional store (#108), so `/panel` has something to show. Off by default; the public demo
   * turns it on. It never touches a merchant's store and the seeded store stays simulated.
   */
  readonly seedDemoSales: boolean;
  /**
   * The fixed amount the demo discount charges in this deployment (ADR-0024, #330), or `null` when
   * the discount is off. Built only in `APP_ENV=debug`; a production deployment always gets `null`,
   * so no store on it can be charged a demonstration amount.
   */
  readonly demoDiscountCharge: Money | null;
  /**
   * Reviewer accounts provisioned from configuration on every boot (#291), as
   * `OPERATOR_REVIEWERS` pairs. Empty when unset: only the seeded demo accounts (debug
   * environments) can verify receipts then. See `ProvisionReviewers` and `docs/OPERATIONS.md`.
   */
  readonly operatorReviewers: readonly ReviewerProvision[];
  /**
   * Password for every account in `operatorReviewers`; required with them, at least the sign-up
   * minimum. Never logged, stored or returned.
   */
  readonly operatorReviewerPassword: string;
  readonly pey: PeyConfig | null;
  readonly webhookSecretOverlapMs: number;
  readonly suspendedAlertAfterMs: number;
  /** Days the exit-check evidence (receipt, amount, time) is kept and listed (#85). */
  readonly auditEvidenceRetentionDays: number;
  /**
   * Windows of the shopper purchase-data sweep (#105): sessions and carts after expiry, unpaid
   * checkouts after creation, and receipts (with their paid checkouts) after issue. Defaults in
   * `RETENTION_*`; the runbook is `docs/OPERATIONS.md`.
   */
  readonly retention: RetentionWindows;
  readonly authThrottle: AuthThrottleLimits;
  readonly pwaDistPath: string | null;
  readonly secrets: SecretsConfig | null;
  readonly invoicingProvider: InvoicingProvider;
  /**
   * Stores that may charge real money (`LIVE_PAYMENT_STORES`, #31). Unset: only the team's
   * `store-katia`, the hackathon rule. A comma-separated list of store ids replaces it, and `*`
   * lifts the restriction (every store whose CoDi account is `ACTIVE`). Every other store is
   * simulated, even with an active account.
   */
  // HACKATHON(#31): remove after Hackatón México 2026
  readonly livePaymentStores: readonly StoreId[] | 'all';
}

/** Builds the typed configuration from the validated environment. Cross-field rules live here. */
function buildConfig(env: RawConfig): Config {
  const dev = env.ADAPTERS === 'fake';
  const appEnv = resolveAppEnv(env.APP_ENV, dev);
  const debug = appEnv === 'debug';

  const required = (name: string, value: string, fallback: string): string => {
    if (value) return value;
    if (dev) return fallback;
    throw new Error(`${name} is required when ADAPTERS=${env.ADAPTERS}`);
  };

  /**
   * Demonstration data and accounts only exist in the debug environment (ADR-0021). Refusing at
   * boot, instead of silently ignoring the flag, makes a misconfigured production deploy loud.
   */
  const demoSeed = (name: string, value: boolean): boolean => {
    if (!value) return false;
    if (!debug) {
      throw new Error(
        `${name}=true requires APP_ENV=debug: a production deployment must not seed demonstration data or accounts`,
      );
    }
    return true;
  };

  const authLimit = (base: AuthThrottleLimits['merchantSignInEmail'], limit: number) => ({
    ...base,
    limit,
  });

  const operator = operatorReviewers(env.OPERATOR_REVIEWERS, env.OPERATOR_REVIEWER_PASSWORD);

  /**
   * The demo discount (ADR-0024, #330) follows the same gate as the demonstration data: on by
   * default in debug, never in production, and turning it on in production fails the boot. The
   * charge is validated only while the discount is on: with it off the setting has no effect.
   */
  const demoDiscount =
    env.DEMO_DISCOUNT === SEED_DEFAULT ? debug : demoSeed('DEMO_DISCOUNT', env.DEMO_DISCOUNT);
  const demoDiscountCharge = demoDiscount ? demoDiscountChargeSetting(env.DEMO_DISCOUNT_CHARGE) : null;

  return {
    port: env.PORT,
    adapters: env.ADAPTERS,
    appEnv,
    build: env.BUILD_SHA || env.RENDER_GIT_COMMIT || 'unknown',
    databasePath: env.DATABASE_PATH || ':memory:',
    allowedOrigins: (env.ALLOWED_ORIGINS || DEV_ALLOWED_ORIGINS)
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    receiptSigning: receiptSigning(env, required),
    // The simulated provider signs and verifies its own deliveries inside this process. Outside the
    // dev adapters a published default would let anyone forge a "paid" event, so an unset secret
    // becomes a random one per boot (HACKATHON(#31) hardening; nothing external ever needs it).
    fakeWebhookSecret:
      env.FAKE_WEBHOOK_SECRET || (dev ? DEV_DEFAULTS.webhookSecret : randomBytes(32).toString('hex')),
    googleClientId: env.GOOGLE_CLIENT_ID,
    webhookSecretOverlapMs: env.WEBHOOK_SECRET_OVERLAP_MS,
    suspendedAlertAfterMs: env.SUSPENDED_ALERT_AFTER_MS,
    auditEvidenceRetentionDays: env.AUDIT_EVIDENCE_RETENTION_DAYS,
    retention: {
      sessionCartHours: env.RETENTION_SESSION_CART_HOURS,
      unpaidCheckoutDays: env.RETENTION_UNPAID_CHECKOUT_DAYS,
      receiptDays: env.RETENTION_RECEIPT_DAYS,
    },
    authThrottle: {
      merchantSignInEmail: authLimit(
        AUTH_THROTTLE_LIMITS.merchantSignInEmail,
        env.AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX,
      ),
      merchantSignInIp: authLimit(
        AUTH_THROTTLE_LIMITS.merchantSignInIp,
        env.AUTH_THROTTLE_MERCHANT_SIGN_IN_IP_MAX,
      ),
      googleSignInIp: authLimit(AUTH_THROTTLE_LIMITS.googleSignInIp, env.AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX),
      merchantSignUpIp: authLimit(
        AUTH_THROTTLE_LIMITS.merchantSignUpIp,
        env.AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX,
      ),
      shopperSessionBurst: authLimit(
        AUTH_THROTTLE_LIMITS.shopperSessionBurst,
        env.AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX,
      ),
      shopperSessionHourly: authLimit(
        AUTH_THROTTLE_LIMITS.shopperSessionHourly,
        env.AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX,
      ),
    },
    seedDemoCatalog:
      env.SEED_DEMO_CATALOG === SEED_DEFAULT
        ? dev && debug
        : demoSeed('SEED_DEMO_CATALOG', env.SEED_DEMO_CATALOG),
    // Off by default in every adapter mode: demonstration sales are opt-in, even in debug mode.
    seedDemoSales: demoSeed('SEED_DEMO_SALES', env.SEED_DEMO_SALES === true),
    demoDiscountCharge,
    operatorReviewers: operator.reviewers,
    operatorReviewerPassword: operator.password,
    pwaDistPath: env.PWA_DIST_PATH,
    pey: dev
      ? null
      : {
          apiKey: required('PEY_API_KEY', env.PEY_API_KEY, ''),
          baseUrl: env.PEY_API_BASE_URL,
          webhookSecret: required('PEY_WEBHOOK_SECRET', env.PEY_WEBHOOK_SECRET, ''),
          apiKeyId: env.PEY_API_KEY_ID,
        },
    secrets: secretsConfig(env),
    invoicingProvider: invoicingProvider(env.INVOICING_PROVIDER, env.ADAPTERS),
    livePaymentStores: env.LIVE_PAYMENT_STORES,
  };
}

const ConfigSchema = z.pipe(
  RawConfigSchema,
  z.transform((env): Config => buildConfig(env)),
);

/**
 * `AppConfig` is the output type of the configuration schema (#193): the schema validates the
 * environment and this type is what the composition root consumes.
 */
export type AppConfig = z.infer<typeof ConfigSchema>;

/**
 * Reads and validates configuration from environment variables through `ConfigSchema`.
 * Fails fast naming the variable and its expected shape; secret values are never echoed.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const variable = issue?.path.join('.') || 'configuration';
    throw new Error(`Invalid ${variable}: ${issue?.message ?? 'invalid value'}`);
  }
  return parsed.data;
}

/**
 * Generated documentation for every environment variable (#193). `.env.example` and the
 * environment table in docs/OPERATIONS.md are rendered from this list by
 * `npm run env:docs`; `npm run env:docs:check` fails when they drift.
 */
export interface EnvVariableDoc {
  readonly name: string;
  readonly group: string;
  readonly description: string;
  /** Shown as the value in `.env.example`; never a real secret. */
  readonly example: string;
  /** When the variable must be set, e.g. "ADAPTERS=production". */
  readonly required?: string;
  /** A secret's example is always empty and the docs warn not to commit it. */
  readonly secret?: boolean;
  /** Variables read by another package's build are documented but not part of API config. */
  readonly consumer?: 'api' | 'pwa';
}

export const ENV_VARIABLES: readonly EnvVariableDoc[] = [
  {
    name: 'ADAPTERS',
    group: 'Adapters and deployment',
    description:
      'Adapter family wired by the composition root: fake, sandbox or production. pey has no test environment yet; sandbox is reserved and production is tested with real MXN 0.01 charges.',
    example: 'fake',
  },
  {
    name: 'APP_ENV',
    group: 'Adapters and deployment',
    description:
      'What this deployment is for (ADR-0021): `debug` is the demonstration/development environment and the only one allowed to seed demo stores, the demo catalog, demonstration sales and the published demo accounts; `production` is a real tenant deployment and refuses those flags at boot. Default: `debug` with ADAPTERS=fake, `production` otherwise. The public demo sets `debug` explicitly (it still uses the real payment adapters for `katia`).',
    example: 'debug',
  },
  {
    name: 'DEMO_DISCOUNT',
    group: 'Adapters and deployment',
    description:
      'Demo discount (ADR-0024, #330): every basket is charged DEMO_DISCOUNT_CHARGE instead of its real total, and the shopper sees the real prices plus "Descuento de demostración". On by default in APP_ENV=debug and always off in production: `true` with APP_ENV=production stops the boot. It is a real, tiny charge (the money path exercises pey end to end), never a simulated one. A payer\u2019s bank may refuse MXN 0.01 (a Banamex payer answered code 0264 on 2026-12-01 while MXN 1.00 settled), so DEMO_DISCOUNT_CHARGE is a setting and not a constant.',
    example: '',
  },
  {
    name: 'DEMO_DISCOUNT_CHARGE',
    group: 'Adapters and deployment',
    description:
      'Amount charged for every basket while the demo discount is on (ADR-0024, #330), in pesos with at most two decimals and at least 0.01, parsed with Money.parseDecimal. Default 0.01. Ignored (and allowed unset) when DEMO_DISCOUNT is off. The public demo keeps it editable in the Render dashboard because a payer\u2019s bank may refuse MXN 0.01 (Banamex code 0264 on 2026-12-01, while MXN 1.00 settled): switching to 1.00 needs no code deploy.',
    example: '0.01',
  },
  {
    name: 'PORT',
    group: 'Adapters and deployment',
    description: 'HTTP port the API listens on.',
    example: '3000',
  },
  {
    name: 'DATABASE_PATH',
    group: 'Adapters and deployment',
    description:
      'SQLite file path. `:memory:` keeps everything in memory (lost on restart); production points at the persistent disk (/var/data/al-tiro.db, ADR-0007).',
    example: ':memory:',
  },
  {
    name: 'SEED_DEMO_CATALOG',
    group: 'Adapters and deployment',
    description:
      'Loads the fictional demo catalog into the seeded stores. Defaults to true in fake mode; any other mode must opt in, and only with APP_ENV=debug (ADR-0021).',
    example: '',
  },
  {
    name: 'SEED_DEMO_SALES',
    group: 'Adapters and deployment',
    description:
      'Loads a deterministic week of demonstration sales, receipts and exit checks into the seeded fictional store for the demo (#108), so /panel shows a populated dashboard labelled "Datos de demostración". It also seeds one account per role (buyer, seller, reviewer and `admin`), all with the published password `al-tiro-demo`; the `admin` account can read every store\u2019s owner email and numbers at `GET /v1/admin/overview`. Off by default; the public demo turns it on. Only allowed with APP_ENV=debug (the boot fails otherwise, ADR-0021): a production deployment must never seed demonstration data or accounts. It writes only to the demo store, never to a merchant\u2019s store, and the demo store stays simulated so it can never charge real money.',
    example: '',
  },
  {
    name: 'PWA_DIST_PATH',
    group: 'Adapters and deployment',
    description:
      'Directory of the built PWA to serve from the API (single-origin deployment). Empty = API only.',
    example: '',
  },
  {
    name: 'ALLOWED_ORIGINS',
    group: 'Adapters and deployment',
    description:
      'Comma-separated browser origins allowed to call the API. Only needed when the PWA calls the API cross-origin.',
    example: 'http://localhost:5173',
  },
  {
    name: 'BUILD_SHA',
    group: 'Adapters and deployment',
    description:
      'Commit SHA reported by /health. Optional: falls back to Render’s RENDER_GIT_COMMIT, then unknown.',
    example: '',
  },
  {
    name: 'RENDER_GIT_COMMIT',
    group: 'Adapters and deployment',
    description:
      'Commit SHA Render injects on every deploy; the fallback for /health when BUILD_SHA is unset.',
    example: '',
  },
  {
    name: 'RECEIPT_KEY_ID',
    group: 'Receipt signing',
    description: 'Key id stored with every signed receipt (rotation-safe).',
    example: 'k1',
  },
  {
    name: 'RECEIPT_ED25519_PRIVATE_KEY',
    group: 'Receipt signing',
    description:
      'PKCS#8 Ed25519 private key PEM with literal \\n newlines. Setting it switches receipt signing from HMAC to Ed25519.',
    example: '',
    secret: true,
  },
  {
    name: 'RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS',
    group: 'Receipt signing',
    description:
      'Previous signing keys still accepted while their receipts are live: kid=PUBLIC_PEM;kid=PUBLIC_PEM.',
    example: '',
  },
  {
    name: 'RECEIPT_HMAC_SECRET',
    group: 'Receipt signing',
    description:
      'HMAC secret (at least 32 characters) used when no Ed25519 key is set. Required outside fake mode.',
    example: '',
    secret: true,
    required: 'ADAPTERS != fake (without Ed25519)',
  },
  {
    name: 'FAKE_WEBHOOK_SECRET',
    group: 'Payments (pey)',
    description:
      'Secret the simulated provider signs its own webhooks with. Unset: a published development value with ADAPTERS=fake, a random one per boot otherwise (nothing outside the process ever needs it).',
    example: '',
    secret: true,
  },
  {
    name: 'PEY_API_KEY',
    group: 'Payments (pey)',
    description:
      'The demonstration store’s pey API key (portal.pey.mx → Developer). Required with ADAPTERS=production; every other live store uses its own key from the secret store.',
    example: '',
    required: 'ADAPTERS != fake',
    secret: true,
  },
  {
    name: 'PEY_API_BASE_URL',
    group: 'Payments (pey)',
    description: 'pey API base URL; must use HTTPS. Defaults to https://api.pey.mx.',
    example: 'https://api.pey.mx',
  },
  {
    name: 'PEY_WEBHOOK_SECRET',
    group: 'Payments (pey)',
    description: 'whsec_… secret that verifies pey webhook deliveries for the API key above.',
    example: '',
    required: 'ADAPTERS != fake',
    secret: true,
  },
  {
    name: 'PEY_API_KEY_ID',
    group: 'Payments (pey)',
    description:
      'The key’s apiKeyId (not a secret; in every webhook). Optional: routes deliveries to the demonstration store whatever webhook URL the key uses.',
    example: '',
  },
  {
    name: 'LIVE_PAYMENT_STORES',
    group: 'Payments (pey)',
    description:
      'Stores that may use their merchant\u2019s own pey account and charge real money (#31): comma-separated store ids, or "*" for every store whose CoDi account is ACTIVE. Defaults to store-katia; a list with no store id stops the boot, and at boot and every maintenance pass a `live` record outside the list is moved back to simulated (logged as `store outside the live-payments allowlist moved to simulated payments`) and the credentials a third party left there are deleted: the stored API key and webhook secrets, and the pey key and bank account ids on the record (logged as `third-party payment credentials dropped from a store outside the allowlist`). Account webhooks for those stores are ignored. Every other store runs in hackathon demo mode. HACKATHON(#31): remove after Hackatón México 2026.',
    example: 'store-katia',
  },
  {
    name: 'WEBHOOK_SECRET_OVERLAP_MS',
    group: 'Payments (pey)',
    description:
      'How long a retired webhook secret keeps authenticating deliveries after a rotation (ADR-0010). Default 86400000 (24 h); 0 disables the overlap.',
    example: '',
  },
  {
    name: 'SUSPENDED_ALERT_AFTER_MS',
    group: 'Operations',
    description:
      'How long a store may stay suspended before maintenance logs a `store suspended for too long` error. Default 86400000 (24 h); 0 disables.',
    example: '',
  },
  {
    name: 'AUDIT_EVIDENCE_RETENTION_DAYS',
    group: 'Operations',
    description:
      'Days the exit-check evidence is kept (#85): the staff panel lists the store’s differences (receipt, amount, time) inside this window and the hourly maintenance deletes checks older than it. Default 90; between 1 and 3650. No shopper identifier is stored with a check.',
    example: '',
  },
  {
    name: 'RETENTION_SESSION_CART_HOURS',
    group: 'Operations',
    description:
      'Hours a shopping session and its cart are kept after the session expiry (#105): the hourly maintenance deletes older rows in store-scoped batches. Default 24; between 1 and 8760. A cart cannot outlive its session, so both windows are the same.',
    example: '',
  },
  {
    name: 'RETENTION_UNPAID_CHECKOUT_DAYS',
    group: 'Operations',
    description:
      'Days a checkout that never produced a receipt is kept (#105). Default 7; between 1 and 3650. A paid checkout referenced by a receipt is never deleted by this sweep: it leaves with its receipt after `RETENTION_RECEIPT_DAYS`.',
    example: '',
  },
  {
    name: 'RETENTION_RECEIPT_DAYS',
    group: 'Operations',
    description:
      'Days a receipt is kept (#105). Default 366; between 366 and 3650. The floor is the dashboard’s largest window (366 days); a shorter value would delete receipts it can still request and silently truncate the numbers. The receipt and its paid checkout are deleted together, never one without the other.',
    example: '',
  },
  {
    name: 'OPERATOR_REVIEWERS',
    group: 'Operations',
    description:
      'Reviewer accounts provisioned from configuration at boot (#291), as comma-separated storeId=email pairs (for example store-katia=caja.katia@al-tiro.mx). Each pair becomes a reviewer account bound to that store; the run is idempotent, an unknown store or an email that already belongs to another account is logged as a warning and skipped, and never converted. Empty = none: only the seeded demo reviewer (debug environments) can verify receipts. Pairs are handled by ProvisionReviewers and the password is required with them.',
    example: '',
  },
  {
    name: 'OPERATOR_REVIEWER_PASSWORD',
    group: 'Operations',
    description:
      'Password for every account in OPERATOR_REVIEWERS; at least 10 characters (the sign-up minimum, shared with `MIN_MERCHANT_PASSWORD_LENGTH`). Required when OPERATOR_REVIEWERS is set. Rotating it rewrites the provisioned hashes on the next boot. The value is never logged, stored in the repository or returned by the API.',
    example: '',
    required: 'OPERATOR_REVIEWERS is set',
    secret: true,
  },
  {
    name: 'SECRETS_MASTER_KEY',
    group: 'Operations',
    description:
      'Master key (32 bytes base64, `openssl rand -base64 32`) that encrypts per-store secrets at rest (ADR-0006). Required with ADAPTERS=production (#177); losing it makes every stored secret unreadable.',
    example: '',
    required: 'ADAPTERS=production',
    secret: true,
  },
  {
    name: 'SECRETS_MASTER_KEY_ID',
    group: 'Operations',
    description: 'Id stored with every encrypted value; change it when rotating the master key.',
    example: 'k1',
  },
  {
    name: 'SECRETS_PREVIOUS_MASTER_KEYS',
    group: 'Operations',
    description:
      'Retired master keys still accepted for decryption after a rotation, as kid=base64;kid=base64.',
    example: '',
    secret: true,
  },
  {
    name: 'INVOICING_PROVIDER',
    group: 'Operations',
    description:
      'CFDI invoicing provider: off (default) or fake (in-memory PAC, refused outside ADAPTERS=fake). Real PACs arrive with #132.',
    example: 'off',
  },
  {
    name: 'GOOGLE_CLIENT_ID',
    group: 'Sign in with Google',
    description:
      'Public Google OAuth web client id used to verify ID tokens (#117, ADR-0012). Optional: without it the PWA hides the Google button and the API answers 503.',
    example: '',
  },
  ...AUTH_THROTTLE_VARIABLES(),
  {
    name: 'VITE_API_BASE_URL',
    group: 'PWA build',
    description: 'API origin baked into the PWA bundle at build time. Empty = same origin as the PWA.',
    example: '',
    consumer: 'pwa',
  },
  {
    name: 'VITE_GOOGLE_CLIENT_ID',
    group: 'PWA build',
    description:
      'Public Google client id inlined into the PWA at build time (same value as GOOGLE_CLIENT_ID).',
    example: '',
    consumer: 'pwa',
  },
];

function AUTH_THROTTLE_VARIABLES(): EnvVariableDoc[] {
  const buckets: readonly [string, string, number][] = [
    [
      'merchant-sign-in per email',
      'AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX',
      AUTH_THROTTLE_LIMITS.merchantSignInEmail.limit,
    ],
    [
      'merchant sign-in per IP',
      'AUTH_THROTTLE_MERCHANT_SIGN_IN_IP_MAX',
      AUTH_THROTTLE_LIMITS.merchantSignInIp.limit,
    ],
    [
      'Google sign-in per IP',
      'AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX',
      AUTH_THROTTLE_LIMITS.googleSignInIp.limit,
    ],
    [
      'merchant sign-up per IP',
      'AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX',
      AUTH_THROTTLE_LIMITS.merchantSignUpIp.limit,
    ],
    [
      'shopper session burst',
      'AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX',
      AUTH_THROTTLE_LIMITS.shopperSessionBurst.limit,
    ],
    [
      'shopper session hourly',
      'AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX',
      AUTH_THROTTLE_LIMITS.shopperSessionHourly.limit,
    ],
  ];
  return buckets.map(([label, name, limit]) => ({
    name,
    group: 'Authentication rate limits',
    description: `Overrides the ${label} limit (default ${limit}); the window stays policy. Keep unset in production.`,
    example: String(limit),
  }));
}

// ---------------------------------------------------------------------------------------------
// Cross-field / format parsers. They run on already-trimmed, schema-validated strings and name the
// variable in every error; secret values are never included.
// ---------------------------------------------------------------------------------------------

/** The demo discount charge when `DEMO_DISCOUNT_CHARGE` is unset: MXN 0.01 (ADR-0024). */
export const DEFAULT_DEMO_DISCOUNT_CHARGE = '0.01';

/**
 * `DEMO_DISCOUNT_CHARGE` (ADR-0024, #330): a peso amount with at most two decimals, at least one
 * centavo, parsed by `Money.parseDecimal` (never a float). The minimum exists because a CoDi
 * request for zero cannot be paid; the setting exists because a payer's bank refused MXN 0.01.
 */
function demoDiscountChargeSetting(raw: string): Money {
  const value = raw.trim() || DEFAULT_DEMO_DISCOUNT_CHARGE;
  const parsed = Money.parseDecimal(value);
  if (!parsed.ok) {
    throw new Error(
      'Invalid DEMO_DISCOUNT_CHARGE: expected a peso amount with at most two decimals, for example 0.01 or 1.00',
    );
  }
  if (parsed.value.isZero()) {
    throw new Error(
      'Invalid DEMO_DISCOUNT_CHARGE: expected at least MXN 0.01; a CoDi payment request cannot charge zero',
    );
  }
  return parsed.value;
}

function invoicingProvider(raw: InvoicingProvider, adapters: AdapterMode): InvoicingProvider {
  if (raw === 'fake' && adapters !== 'fake') {
    throw new Error('INVOICING_PROVIDER=fake is only allowed with ADAPTERS=fake');
  }
  return raw;
}

/**
 * `OPERATOR_REVIEWERS` (`storeId=email,…`) and `OPERATOR_REVIEWER_PASSWORD` (#291). An invalid
 * pair fails the boot instead of silently leaving a store without a reviewer; the password is
 * required with the list and held to the sign-up minimum, and never appears in an error.
 */
function operatorReviewers(
  rawReviewers: string,
  rawPassword: string,
): { readonly reviewers: readonly ReviewerProvision[]; readonly password: string } {
  const entries = rawReviewers
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  // `,` or ` , ` would otherwise mean "nobody": say so at boot instead.
  if (rawReviewers.trim() !== '' && entries.length === 0) {
    throw new Error(
      'OPERATOR_REVIEWERS lists no store: use storeId=email pairs separated by commas, or unset it',
    );
  }

  const reviewers = entries.map((entry): ReviewerProvision => {
    const separator = entry.indexOf('=');
    const id = separator > 0 ? entry.slice(0, separator).trim() : '';
    const email = separator > 0 ? entry.slice(separator + 1).trim() : '';
    if (!STORE_ID_SHAPE.test(id) || !isValidMerchantEmail(email)) {
      throw new Error(
        `Invalid OPERATOR_REVIEWERS: expected storeId=email pairs separated by commas: "${entry}"`,
      );
    }
    return { storeId: storeId(id), email: normalizeMerchantEmail(email) };
  });

  if (reviewers.length === 0) return { reviewers, password: rawPassword };
  if (rawPassword.length === 0) {
    throw new Error('OPERATOR_REVIEWER_PASSWORD is required when OPERATOR_REVIEWERS is set');
  }
  if (rawPassword.length < MIN_MERCHANT_PASSWORD_LENGTH) {
    throw new Error(
      `OPERATOR_REVIEWER_PASSWORD must be at least ${MIN_MERCHANT_PASSWORD_LENGTH} characters (the sign-up minimum)`,
    );
  }
  return { reviewers, password: rawPassword };
}

/** `SECRETS_MASTER_KEY` (base64, 32 bytes) + id + `SECRETS_PREVIOUS_MASTER_KEYS` (`kid=base64;…`). */
function secretsConfig(env: RawConfig): SecretsConfig | null {
  if (!env.SECRETS_MASTER_KEY) {
    if (env.SECRETS_PREVIOUS_MASTER_KEYS) {
      throw new Error('SECRETS_PREVIOUS_MASTER_KEYS requires SECRETS_MASTER_KEY');
    }
    if (env.ADAPTERS === 'production') throw new Error(MISSING_PRODUCTION_SECRETS_MESSAGE);
    return null;
  }
  const activeKey = {
    id: masterKeyId(env.SECRETS_MASTER_KEY_ID || 'k1', 'SECRETS_MASTER_KEY_ID'),
    key: masterKeyBytes(env.SECRETS_MASTER_KEY, 'SECRETS_MASTER_KEY'),
  };
  const previousKeys = (env.SECRETS_PREVIOUS_MASTER_KEYS || '')
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separator = entry.indexOf('=');
      if (separator <= 0) {
        throw new Error('Invalid SECRETS_PREVIOUS_MASTER_KEYS entry (expected kid=base64)');
      }
      const id = masterKeyId(entry.slice(0, separator), 'SECRETS_PREVIOUS_MASTER_KEYS');
      return {
        id,
        key: masterKeyBytes(entry.slice(separator + 1), `SECRETS_PREVIOUS_MASTER_KEYS (${id})`),
      };
    });
  const ids = [activeKey.id, ...previousKeys.map((key) => key.id)];
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) throw new Error(`Duplicate secrets master key id "${duplicate}"`);
  return { activeKey, previousKeys };
}

function masterKeyId(id: string, name: string): string {
  if (!MASTER_KEY_ID.test(id)) {
    throw new Error(`${name}: key id must be 1 to 32 characters [A-Za-z0-9._-]`);
  }
  return id;
}

function masterKeyBytes(raw: string, name: string): Uint8Array {
  const bytes = /^[A-Za-z0-9+/]+={0,2}$/.test(raw) ? Buffer.from(raw, 'base64') : null;
  if (!bytes || bytes.toString('base64') !== raw || bytes.length !== 32) {
    throw new Error(`${name} must be ${MASTER_KEY_HINT}`);
  }
  return bytes;
}

function receiptSigning(
  env: RawConfig,
  required: (name: string, value: string, fallback: string) => string,
): ReceiptSigningConfig {
  const keyId = env.RECEIPT_KEY_ID || 'k1';
  if (env.RECEIPT_ED25519_PRIVATE_KEY) {
    return {
      kind: 'ed25519',
      keyId,
      privateKeyPem: unescapePem(env.RECEIPT_ED25519_PRIVATE_KEY),
      previousPublicKeys: (env.RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS || '')
        .split(';')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
          const [id, ...pem] = entry.split('=');
          if (!id || pem.length === 0) throw new Error('Invalid RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS');
          return { keyId: id, publicKeyPem: unescapePem(pem.join('=')) };
        }),
    };
  }
  const secret = required('RECEIPT_HMAC_SECRET', env.RECEIPT_HMAC_SECRET, DEV_DEFAULTS.receiptSecret);
  if (secret.length < 32) throw new Error('RECEIPT_HMAC_SECRET must be at least 32 characters');
  return { kind: 'hmac', keyId, secret };
}

/** PEM keys in env vars usually carry literal `\n`. */
const unescapePem = (pem: string): string => pem.replace(/\\n/g, '\n');
