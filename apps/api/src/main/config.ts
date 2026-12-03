import { WEBHOOK_SECRET_OVERLAP_MS, isValidPaymentAccountId } from '@al-tiro/domain';
import { AUTH_THROTTLE_LIMITS, type AuthThrottleLimits } from '../application/services/auth-throttle.js';

/** Which adapter family the composition root wires. See docs/ARCHITECTURE.md. */
export const ADAPTER_MODES = ['fake', 'sandbox', 'production'] as const;
export type AdapterMode = (typeof ADAPTER_MODES)[number];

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

export interface AppConfig {
  readonly port: number;
  readonly adapters: AdapterMode;
  /**
   * Commit SHA of the running build, reported by `/health` (#187). `BUILD_SHA` (set by a runner
   * that knows the commit), else Render's own `RENDER_GIT_COMMIT`, else `unknown` locally.
   */
  readonly build: string;
  /** SQLite file path, or `:memory:` (data lost on restart). */
  readonly databasePath: string;
  /** Browser origins allowed to call the API (the PWA). */
  readonly allowedOrigins: readonly string[];
  readonly receiptSigning: ReceiptSigningConfig;
  /** Deprecated bootstrap staff bearer token per store (#191); runtime tokens live in the database. */
  readonly staffTokens: readonly { storeId: string; token: string }[];
  /** Sign-in PINs shown at the store counter, one per store. Demo defaults are published. */
  readonly staffPins: readonly { storeId: string; pin: string }[];
  /** Secret the fake payment provider signs its webhooks with (`ADAPTERS=fake` only). */
  readonly fakeWebhookSecret: string;
  /**
   * Public Google OAuth **web** client id used to verify Google ID tokens (#117, ADR-0012).
   * Optional in every mode: without it the Google endpoint answers `identity-provider-unavailable`
   * and the PWA hides the button; email + password keeps working. Not a secret.
   */
  readonly googleClientId: string | null;
  /** Load the test/demo catalog into the empty demo store. Only ever true with `ADAPTERS=fake`. */
  readonly seedDemoCatalog: boolean;
  /** pey credentials; `null` with `ADAPTERS=fake`. */
  readonly pey: PeyConfig | null;
  /**
   * How long a retired webhook secret keeps authenticating deliveries after a key/secret rotation
   * (#109, ADR-0010). Defaults to the domain's 24 h. The same value is used by the webhook
   * parsers, the merchant-facing deadline and the cleanup job, so they cannot disagree.
   */
  readonly webhookSecretOverlapMs: number;
  /**
   * How long a store may stay suspended before the maintenance run logs one
   * `store suspended for too long` error per store and run (#115). Defaults to 24 h; `0`
   * disables the alert.
   */
  readonly suspendedAlertAfterMs: number;
  /**
   * Authentication rate limits (#110). Production uses the policy defaults; the `AUTH_THROTTLE_*`
   * environment variables override the per-bucket limit (never the window) for load tests and for
   * the E2E suite, whose workers share one client IP and create many accounts.
   */
  readonly authThrottle: AuthThrottleLimits;
  /** Directory of the built PWA to serve from the same origin; `null` when it runs apart. */
  readonly pwaDistPath: string | null;
  /**
   * Master keys of the encrypted `SecretStore`. `null` only when `SECRETS_MASTER_KEY` is unset in
   * fake or sandbox mode; `ADAPTERS=production` refuses to boot without it (#177).
   */
  readonly secrets: SecretsConfig | null;
  /**
   * CFDI provider behind `InvoicingGateway` (#121, ADR-0013). `off` (default) wires none: nothing
   * can be invoiced. `fake` is the in-memory PAC and is refused outside `ADAPTERS=fake`, so a
   * deployment can never hand shoppers a CFDI without fiscal validity. Real PACs arrive with #132.
   */
  readonly invoicingProvider: InvoicingProvider;
}

export const INVOICING_PROVIDERS = ['off', 'fake'] as const;
export type InvoicingProvider = (typeof INVOICING_PROVIDERS)[number];

/** Default `SUSPENDED_ALERT_AFTER_MS`: a store suspended for a day needs a human to act (#115). */
export const DEFAULT_SUSPENDED_ALERT_AFTER_MS = 24 * 60 * 60 * 1_000;

/** Published demo PIN: the store is fictional and the demo needs judges to get in. */
export const DEMO_STAFF_PIN = '4821';
/** Same for the real demonstration store; a real merchant sets its own PIN in the environment. */
export const KATIA_STAFF_PIN = '4822';

const DEV_DEFAULTS = {
  receiptSecret: 'dev-only-receipt-secret-change-me-0123456789',
  staffTokens: 'store-demo:demo-staff-token,store-katia:demo-staff-token-katia',
  staffPins: `store-demo:${DEMO_STAFF_PIN},store-katia:${KATIA_STAFF_PIN}`,
  webhookSecret: 'dev-only-webhook-secret',
} as const;

/**
 * The one boot error for a production deploy without a durable merchant secret store (#177).
 * Exported so the composition root refuses the same way when it is handed a hand-built config.
 */
export const MISSING_PRODUCTION_SECRETS_MESSAGE =
  'SECRETS_MASTER_KEY is required when ADAPTERS=production: without it merchant pey credentials ' +
  'would only live in memory and be lost on the next restart while their stores still say ' +
  '"connected". Generate one with `openssl rand -base64 32`, set it in the deploy environment ' +
  'before deploying, and see docs/OPERATIONS.md (Merchant secrets).';

/**
 * Reads and validates configuration from environment variables. Fails fast on invalid values.
 * `eslint-disable-next-line complexity` — the schema-driven rewrite is tracked in #193.
 */
// eslint-disable-next-line complexity -- config.ts becomes schema-driven in #193
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = Number(env['PORT'] ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`Invalid PORT: "${env['PORT']}"`);
  }

  const adapters = (env['ADAPTERS'] ?? 'fake') as AdapterMode;
  if (!ADAPTER_MODES.includes(adapters)) {
    throw new Error(`Invalid ADAPTERS: "${env['ADAPTERS']}". Expected one of: ${ADAPTER_MODES.join(', ')}`);
  }
  const dev = adapters === 'fake';
  const secrets = secretsConfig(env);
  // A production deploy must never start on the in-memory fallback: the store record would
  // outlive the credentials and charging would fail after the next restart (#177).
  if (adapters === 'production' && secrets === null) {
    throw new Error(MISSING_PRODUCTION_SECRETS_MESSAGE);
  }
  const required = (name: string, fallback: string): string => {
    const value = env[name]?.trim();
    if (value) return value;
    if (dev) return fallback;
    throw new Error(`${name} is required when ADAPTERS=${adapters}`);
  };

  return {
    port,
    adapters,
    build: env['BUILD_SHA']?.trim() || env['RENDER_GIT_COMMIT']?.trim() || 'unknown',
    databasePath: env['DATABASE_PATH']?.trim() || ':memory:',
    allowedOrigins: (env['ALLOWED_ORIGINS'] ?? 'http://localhost:5173')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    receiptSigning: receiptSigning(env, required),
    staffTokens: parseStaffTokens(required('STAFF_TOKENS', DEV_DEFAULTS.staffTokens)),
    staffPins: parseStaffPins(env['STAFF_PINS']?.trim() || DEV_DEFAULTS.staffPins),
    fakeWebhookSecret: env['FAKE_WEBHOOK_SECRET']?.trim() || DEV_DEFAULTS.webhookSecret,
    googleClientId: env['GOOGLE_CLIENT_ID']?.trim() || null,
    webhookSecretOverlapMs: webhookSecretOverlapMs(env['WEBHOOK_SECRET_OVERLAP_MS']),
    suspendedAlertAfterMs: suspendedAlertAfterMs(env['SUSPENDED_ALERT_AFTER_MS']),
    authThrottle: authThrottle(env),
    seedDemoCatalog: seedDemoCatalog(env, dev),
    pwaDistPath: env['PWA_DIST_PATH']?.trim() || null,
    pey: dev
      ? null
      : {
          apiKey: required('PEY_API_KEY', ''),
          baseUrl: peyBaseUrl(env['PEY_API_BASE_URL']),
          webhookSecret: required('PEY_WEBHOOK_SECRET', ''),
          apiKeyId: peyApiKeyId(env['PEY_API_KEY_ID']),
        },
    secrets,
    invoicingProvider: invoicingProvider(env['INVOICING_PROVIDER'], adapters),
  };
}

function invoicingProvider(raw: string | undefined, adapters: AdapterMode): InvoicingProvider {
  const value = (raw?.trim() || 'off') as InvoicingProvider;
  if (!INVOICING_PROVIDERS.includes(value)) {
    throw new Error(
      `Invalid INVOICING_PROVIDER: "${raw}". Expected one of: ${INVOICING_PROVIDERS.join(', ')}`,
    );
  }
  if (value === 'fake' && adapters !== 'fake') {
    throw new Error('INVOICING_PROVIDER=fake is only allowed with ADAPTERS=fake');
  }
  return value;
}

const MASTER_KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const MASTER_KEY_HINT = '32 bytes encoded as base64 (generate one with: openssl rand -base64 32)';

/**
 * `SECRETS_MASTER_KEY` (base64, 32 bytes) + `SECRETS_MASTER_KEY_ID` (default `k1`), plus
 * `SECRETS_PREVIOUS_MASTER_KEYS` as `kid=base64;kid=base64`. Optional: `null` when no key is set.
 * Error messages name the variable, never its value.
 */
function secretsConfig(env: NodeJS.ProcessEnv): SecretsConfig | null {
  const rawKey = env['SECRETS_MASTER_KEY']?.trim();
  const rawPrevious = env['SECRETS_PREVIOUS_MASTER_KEYS']?.trim();
  if (!rawKey) {
    if (rawPrevious) throw new Error('SECRETS_PREVIOUS_MASTER_KEYS requires SECRETS_MASTER_KEY');
    return null;
  }
  const activeKey = {
    id: masterKeyId(env['SECRETS_MASTER_KEY_ID']?.trim() || 'k1', 'SECRETS_MASTER_KEY_ID'),
    key: masterKeyBytes(rawKey, 'SECRETS_MASTER_KEY'),
  };
  const previousKeys = (rawPrevious ?? '')
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separator = entry.indexOf('=');
      if (separator <= 0) throw new Error('Invalid SECRETS_PREVIOUS_MASTER_KEYS entry (expected kid=base64)');
      const id = masterKeyId(entry.slice(0, separator), 'SECRETS_PREVIOUS_MASTER_KEYS');
      return { id, key: masterKeyBytes(entry.slice(separator + 1), `SECRETS_PREVIOUS_MASTER_KEYS (${id})`) };
    });
  const ids = [activeKey.id, ...previousKeys.map((k) => k.id)];
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
  if (duplicate) throw new Error(`Duplicate secrets master key id "${duplicate}"`);
  return { activeKey, previousKeys };
}

function masterKeyId(id: string, name: string): string {
  if (!MASTER_KEY_ID.test(id)) throw new Error(`${name}: key id must be 1 to 32 characters [A-Za-z0-9._-]`);
  return id;
}

function masterKeyBytes(raw: string, name: string): Uint8Array {
  const bytes = /^[A-Za-z0-9+/]+={0,2}$/.test(raw) ? Buffer.from(raw, 'base64') : null;
  if (!bytes || bytes.toString('base64') !== raw || bytes.length !== 32) {
    throw new Error(`${name} must be ${MASTER_KEY_HINT}`);
  }
  return bytes;
}

/**
 * Fake mode seeds the fictional demo store by default. Any other mode must ask for it
 * explicitly: the catalog is test data and a real deployment has to opt in.
 */
function seedDemoCatalog(env: NodeJS.ProcessEnv, dev: boolean): boolean {
  const flag = env['SEED_DEMO_CATALOG']?.trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return dev;
}

/**
 * `WEBHOOK_SECRET_OVERLAP_MS`: how long a retired webhook secret stays accepted. Defaults to the
 * domain's 24 h overlap; `0` disables the window (every delivery must use the current secret).
 */
function webhookSecretOverlapMs(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) return WEBHOOK_SECRET_OVERLAP_MS;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error('WEBHOOK_SECRET_OVERLAP_MS must be a non-negative integer (milliseconds)');
  }
  return parsed;
}

/**
 * `SUSPENDED_ALERT_AFTER_MS`: how long a store may stay suspended before the maintenance run
 * logs an alert (#115). Defaults to 24 h; `0` disables the alert.
 */
/**
 * `AUTH_THROTTLE_*_MAX` override the limit of one bucket each, keeping the window. Values are
 * positive integers; an invalid one fails boot instead of silently disabling the limiter.
 */
function authThrottle(env: NodeJS.ProcessEnv): AuthThrottleLimits {
  const limit = (variable: string, fallback: number): number => {
    const raw = env[variable]?.trim();
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new Error(`${variable} must be a positive integer (attempts)`);
    }
    return parsed;
  };
  return {
    merchantSignInEmail: {
      ...AUTH_THROTTLE_LIMITS.merchantSignInEmail,
      limit: limit(
        'AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX',
        AUTH_THROTTLE_LIMITS.merchantSignInEmail.limit,
      ),
    },
    merchantSignInIp: {
      ...AUTH_THROTTLE_LIMITS.merchantSignInIp,
      limit: limit('AUTH_THROTTLE_MERCHANT_SIGN_IN_IP_MAX', AUTH_THROTTLE_LIMITS.merchantSignInIp.limit),
    },
    googleSignInIp: {
      ...AUTH_THROTTLE_LIMITS.googleSignInIp,
      limit: limit('AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX', AUTH_THROTTLE_LIMITS.googleSignInIp.limit),
    },
    merchantSignUpIp: {
      ...AUTH_THROTTLE_LIMITS.merchantSignUpIp,
      limit: limit('AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX', AUTH_THROTTLE_LIMITS.merchantSignUpIp.limit),
    },
    staffSignInIp: {
      ...AUTH_THROTTLE_LIMITS.staffSignInIp,
      limit: limit('AUTH_THROTTLE_STAFF_SIGN_IN_IP_MAX', AUTH_THROTTLE_LIMITS.staffSignInIp.limit),
    },
    staffSignInStore: {
      ...AUTH_THROTTLE_LIMITS.staffSignInStore,
      limit: limit('AUTH_THROTTLE_STAFF_SIGN_IN_STORE_MAX', AUTH_THROTTLE_LIMITS.staffSignInStore.limit),
    },
    shopperSessionBurst: {
      ...AUTH_THROTTLE_LIMITS.shopperSessionBurst,
      limit: limit('AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX', AUTH_THROTTLE_LIMITS.shopperSessionBurst.limit),
    },
    shopperSessionHourly: {
      ...AUTH_THROTTLE_LIMITS.shopperSessionHourly,
      limit: limit(
        'AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX',
        AUTH_THROTTLE_LIMITS.shopperSessionHourly.limit,
      ),
    },
  };
}

function suspendedAlertAfterMs(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) return DEFAULT_SUSPENDED_ALERT_AFTER_MS;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error('SUSPENDED_ALERT_AFTER_MS must be a non-negative integer (milliseconds)');
  }
  return parsed;
}

function peyApiKeyId(raw: string | undefined): string | null {
  const value = raw?.trim() || null;
  if (value !== null && !isValidPaymentAccountId(value)) {
    throw new Error('PEY_API_KEY_ID must be the key id pey sends as apiKeyId (letters, digits, _ or -)');
  }
  return value;
}

const PRODUCTION_PEY_BASE_URL = 'https://api.pey.mx';

function peyBaseUrl(raw: string | undefined): string {
  const value = raw?.trim() || PRODUCTION_PEY_BASE_URL;
  if (!value.startsWith('https://')) throw new Error(`PEY_API_BASE_URL must use HTTPS: "${value}"`);
  return value.replace(/\/+$/, '');
}

function receiptSigning(
  env: NodeJS.ProcessEnv,
  required: (name: string, fallback: string) => string,
): ReceiptSigningConfig {
  const keyId = env['RECEIPT_KEY_ID']?.trim() || 'k1';
  const privateKeyPem = env['RECEIPT_ED25519_PRIVATE_KEY']?.trim();
  if (privateKeyPem) {
    return {
      kind: 'ed25519',
      keyId,
      privateKeyPem: unescapePem(privateKeyPem),
      previousPublicKeys: (env['RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS'] ?? '')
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
  const secret = required('RECEIPT_HMAC_SECRET', DEV_DEFAULTS.receiptSecret);
  if (secret.length < 32) throw new Error('RECEIPT_HMAC_SECRET must be at least 32 characters');
  return { kind: 'hmac', keyId, secret };
}

/** `store-a:token1,store-b:token2` */
function parseStaffTokens(raw: string): { storeId: string; token: string }[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separator = entry.indexOf(':');
      const storeId = entry.slice(0, separator);
      const token = entry.slice(separator + 1);
      if (separator <= 0 || token.length < 12)
        throw new Error('Invalid STAFF_TOKENS entry (store:token, token ≥ 12 chars)');
      return { storeId, token };
    });
}

function parseStaffPins(raw: string): { storeId: string; pin: string }[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separator = entry.indexOf(':');
      const storeId = entry.slice(0, separator);
      const pin = entry.slice(separator + 1);
      if (separator <= 0 || !/^\d{4,8}$/.test(pin)) {
        throw new Error('Invalid STAFF_PINS entry (store:pin, 4 to 8 digits)');
      }
      return { storeId, pin };
    });
}

/** PEM keys in env vars usually carry literal `\n`. */
const unescapePem = (pem: string): string => pem.replace(/\\n/g, '\n');
