import { createHmac, timingSafeEqual } from 'node:crypto';
import { header } from '../webhook-signature.js';

/**
 * pey signs every webhook with **Standard Webhooks** (https://www.standardwebhooks.com), not
 * with a custom HMAC: three headers, a `whsec_…` secret and a base64 signature over
 * `{webhook-id}.{webhook-timestamp}.{raw body}`.
 *
 * The signature is computed over the raw body, so callers must parse JSON only after
 * verifying it.
 */
export const WEBHOOK_ID_HEADER = 'webhook-id';
export const WEBHOOK_TIMESTAMP_HEADER = 'webhook-timestamp';
export const WEBHOOK_SIGNATURE_HEADER = 'webhook-signature';

/** Deliveries older or newer than this are rejected, which stops replays. */
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

const SECRET_PREFIX = 'whsec_';
const SIGNATURE_VERSION = 'v1';

export interface StandardWebhookInput {
  readonly secret: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: string;
  readonly now: Date;
  readonly toleranceSeconds?: number;
}

export interface StandardWebhookSignInput {
  readonly secret: string;
  readonly id: string;
  readonly timestamp: number;
  readonly body: string;
}

/** Signs a body the way pey does. Used by tests and by the local webhook simulator. */
export function signStandardWebhook(input: StandardWebhookSignInput): string {
  return `${SIGNATURE_VERSION},${signature(input.secret, input.id, input.timestamp, input.body)}`;
}

export function verifyStandardWebhook(input: StandardWebhookInput): boolean {
  const id = header(input.headers, WEBHOOK_ID_HEADER);
  const timestamp = header(input.headers, WEBHOOK_TIMESTAMP_HEADER);
  const signatures = header(input.headers, WEBHOOK_SIGNATURE_HEADER);
  if (!id || !timestamp || !signatures) return false;

  const seconds = Number(timestamp);
  if (!Number.isInteger(seconds)) return false;

  const tolerance = input.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  const skew = Math.abs(Math.floor(input.now.getTime() / 1_000) - seconds);
  if (skew > tolerance) return false;

  const expected = Buffer.from(signature(input.secret, id, seconds, input.body), 'base64');
  return signatures
    .split(' ')
    .map((candidate) => candidate.split(','))
    .filter(([version]) => version === SIGNATURE_VERSION)
    .some(([, value]) => {
      if (!value) return false;
      const received = Buffer.from(value, 'base64');
      return received.length === expected.length && timingSafeEqual(received, expected);
    });
}

function signature(secret: string, id: string, timestamp: number, body: string): string {
  return createHmac('sha256', secretKey(secret)).update(`${id}.${timestamp}.${body}`).digest('base64');
}

/** `whsec_` secrets are base64 encoded; a plain secret is accepted as-is for local tests. */
function secretKey(secret: string): Buffer {
  const encoded = secret.startsWith(SECRET_PREFIX) ? secret.slice(SECRET_PREFIX.length) : secret;
  const decoded = Buffer.from(encoded, 'base64');
  return decoded.length > 0 && decoded.toString('base64') === encoded ? decoded : Buffer.from(secret, 'utf8');
}
