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
}

export interface AppConfig {
  readonly port: number;
  readonly adapters: AdapterMode;
  /** SQLite file path, or `:memory:` (data lost on restart). */
  readonly databasePath: string;
  /** Browser origins allowed to call the API (the PWA). */
  readonly allowedOrigins: readonly string[];
  readonly receiptSigning: ReceiptSigningConfig;
  readonly staffTokens: readonly { storeId: string; token: string }[];
  /** Sign-in PINs shown at the store counter, one per store. Demo defaults are published. */
  readonly staffPins: readonly { storeId: string; pin: string }[];
  /** Secret the fake payment provider signs its webhooks with (`ADAPTERS=fake` only). */
  readonly fakeWebhookSecret: string;
  /** Load the test/demo catalog into the empty demo store. Only ever true with `ADAPTERS=fake`. */
  readonly seedDemoCatalog: boolean;
  /** pey credentials; `null` with `ADAPTERS=fake`. */
  readonly pey: PeyConfig | null;
  /** Directory of the built PWA to serve from the same origin; `null` when it runs apart. */
  readonly pwaDistPath: string | null;
}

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

/** Reads and validates configuration from environment variables. Fails fast on invalid values. */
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
  const required = (name: string, fallback: string): string => {
    const value = env[name]?.trim();
    if (value) return value;
    if (dev) return fallback;
    throw new Error(`${name} is required when ADAPTERS=${adapters}`);
  };

  return {
    port,
    adapters,
    databasePath: env['DATABASE_PATH']?.trim() || ':memory:',
    allowedOrigins: (env['ALLOWED_ORIGINS'] ?? 'http://localhost:5173')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    receiptSigning: receiptSigning(env, required),
    staffTokens: parseStaffTokens(required('STAFF_TOKENS', DEV_DEFAULTS.staffTokens)),
    staffPins: parseStaffPins(env['STAFF_PINS']?.trim() || DEV_DEFAULTS.staffPins),
    fakeWebhookSecret: env['FAKE_WEBHOOK_SECRET']?.trim() || DEV_DEFAULTS.webhookSecret,
    seedDemoCatalog: seedDemoCatalog(env, dev),
    pwaDistPath: env['PWA_DIST_PATH']?.trim() || null,
    pey: dev
      ? null
      : {
          apiKey: required('PEY_API_KEY', ''),
          baseUrl: peyBaseUrl(env['PEY_API_BASE_URL']),
          webhookSecret: required('PEY_WEBHOOK_SECRET', ''),
        },
  };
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
