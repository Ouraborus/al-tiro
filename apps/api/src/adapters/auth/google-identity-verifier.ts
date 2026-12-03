import { createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto';
import { err, ok, type Err, type Result } from '@al-tiro/domain';
import type { Clock } from '../../application/ports/clock.js';
import type {
  GoogleIdentity,
  GoogleIdentityVerificationError,
  GoogleIdentityVerifier,
} from '../../application/ports/google-identity-verifier.js';
import type { Logger } from '../../application/ports/logger.js';

/** Google's public JWKS for ID tokens. Public keys, not a secret. */
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

/** Both issuer spellings Google has used for ID tokens. */
export const GOOGLE_ID_TOKEN_ISSUERS: readonly string[] = [
  'accounts.google.com',
  'https://accounts.google.com',
];

/** How long fetched keys are reused. Google rotates them rarely; a short cache keeps rotation cheap. */
export const DEFAULT_JWKS_CACHE_TTL_MS = 5 * 60_000;

const JWKS_TIMEOUT_MS = 5_000;

/** Just the slice of `fetch` the verifier needs, so tests inject a plain function. */
export type JwksFetch = (
  url: string,
) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>;

export interface GoogleIdentityVerifierOptions {
  /** Our public Google OAuth client id: the token's `aud` must be exactly this. */
  readonly clientId: string;
  /** The same clock the sessions use; `exp` is compared against it, never `Date.now()`. */
  readonly clock: Clock;
  /** Injectable for tests; defaults to the global `fetch` with a short timeout. */
  readonly fetch?: JwksFetch;
  /** Google's JWKS; overridden only by tests. */
  readonly jwksUrl?: string;
  /** How long a fetched key set stays cached. */
  readonly jwksCacheTtlMs?: number;
  /** Only failure reasons are logged: never the ID token, its claims or the JWKS body. */
  readonly logger?: Logger;
}

interface DecodedIdToken {
  readonly kid: string;
  readonly payload: Record<string, unknown>;
  readonly signature: Buffer;
  /** Exactly `header.payload`, the RS256 signed bytes. */
  readonly signedData: Buffer;
}

const defaultFetch: JwksFetch = (url) => fetch(url, { signal: AbortSignal.timeout(JWKS_TIMEOUT_MS) });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Verifies Google Identity Services ID tokens server-side (ADR-0012), with `node:crypto` and no
 * SDK: decode the JWT, fetch Google's JWKS (cached, refetched once for an unknown `kid`), import
 * the RSA JWK and verify RS256 over `header.payload`, then check `iss`, `aud`, `exp` (injected
 * clock) and `email_verified`.
 *
 * Expected failures are `Result` values: a forged/expired/foreign token is `invalid-token`; an
 * unreachable or unusable JWKS is `provider-unavailable`, so the route can answer 503 and the PWA
 * can keep the email form. Nothing secret is ever logged.
 */
export class GoogleJwksIdentityVerifier implements GoogleIdentityVerifier {
  private readonly clientId: string;
  private readonly clock: Clock;
  private readonly fetch: JwksFetch;
  private readonly jwksUrl: string;
  private readonly cacheTtlMs: number;
  private readonly logger: Logger | null;
  private keys: ReadonlyMap<string, KeyObject> | null = null;
  private keysExpireAtMs = 0;

  constructor(options: GoogleIdentityVerifierOptions) {
    this.clientId = options.clientId;
    this.clock = options.clock;
    this.fetch = options.fetch ?? defaultFetch;
    this.jwksUrl = options.jwksUrl ?? GOOGLE_JWKS_URL;
    this.cacheTtlMs = options.jwksCacheTtlMs ?? DEFAULT_JWKS_CACHE_TTL_MS;
    this.logger = options.logger ?? null;
  }

  async verify(idToken: string): Promise<Result<GoogleIdentity, GoogleIdentityVerificationError>> {
    const decoded = decodeIdToken(idToken);
    if (!decoded.ok) return this.fail(decoded.error);

    const nowMs = this.clock.now().getTime();
    const key = await this.signingKey(decoded.value.kid, nowMs);
    if (!key.ok) return this.fail(key.error);

    let valid: boolean;
    try {
      valid = verifySignature('RSA-SHA256', decoded.value.signedData, key.value, decoded.value.signature);
    } catch {
      // A malformed signature (wrong length, garbage bytes) is a bad token, not a provider problem.
      return this.fail('invalid-token');
    }
    if (!valid) return this.fail('invalid-token');

    const identity = claimsToIdentity(decoded.value.payload, this.clientId, nowMs);
    return identity.ok ? identity : this.fail(identity.error);
  }

  /** The key named by the token's `kid`, refreshing the cache on expiry or on an unknown `kid`. */
  private async signingKey(
    kid: string,
    nowMs: number,
  ): Promise<Result<KeyObject, GoogleIdentityVerificationError>> {
    if (this.keys === null || nowMs >= this.keysExpireAtMs) {
      const refreshed = await this.refreshKeys(nowMs);
      if (!refreshed.ok) return refreshed;
    }
    const cached = this.keys?.get(kid);
    if (cached) return ok(cached);

    // Unknown kid with a warm cache: Google rotated its keys, so refetch exactly once.
    const rotated = await this.refreshKeys(nowMs);
    if (!rotated.ok) return rotated;
    const key = this.keys?.get(kid);
    return key ? ok(key) : err('invalid-token');
  }

  private async refreshKeys(nowMs: number): Promise<Result<void, GoogleIdentityVerificationError>> {
    let response: Awaited<ReturnType<JwksFetch>>;
    try {
      response = await this.fetch(this.jwksUrl);
    } catch {
      return err('provider-unavailable');
    }
    if (!response.ok) return err('provider-unavailable');
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return err('provider-unavailable');
    }
    const keys = parseJwks(body);
    // An empty or unusable key set is the provider's problem, not the token's.
    if (keys === null || keys.size === 0) return err('provider-unavailable');
    this.keys = keys;
    this.keysExpireAtMs = nowMs + this.cacheTtlMs;
    return ok(undefined);
  }

  /** Logs only the reason code; the caller turns it into a Result. */
  private fail(reason: GoogleIdentityVerificationError): Err<GoogleIdentityVerificationError> {
    this.logger?.warn('google identity verification failed', { reason });
    return err(reason);
  }
}

function decodeIdToken(token: string): Result<DecodedIdToken, 'invalid-token'> {
  const parts = token.split('.');
  if (parts.length !== 3) return err('invalid-token');
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    return err('invalid-token');
  }
  if (!isRecord(header) || !isRecord(payload)) return err('invalid-token');
  // Only RS256 is accepted: `none` and HS256 tokens are rejected before any key lookup.
  if (header['alg'] !== 'RS256') return err('invalid-token');
  const kid = header['kid'];
  if (typeof kid !== 'string' || kid.trim() === '') return err('invalid-token');

  const signature = Buffer.from(signaturePart, 'base64url');
  if (signature.length === 0) return err('invalid-token');
  return ok({
    kid: kid.trim(),
    payload,
    signature,
    signedData: Buffer.from(`${headerPart}.${payloadPart}`, 'utf8'),
  });
}

/** Google's JWKS → `kid → public key`. Non-RSA and malformed entries are skipped. */
function parseJwks(body: unknown): Map<string, KeyObject> | null {
  if (!isRecord(body) || !Array.isArray(body['keys'])) return null;
  const keys = new Map<string, KeyObject>();
  for (const entry of body['keys']) {
    if (!isRecord(entry)) continue;
    const kid = entry['kid'];
    const modulus = entry['n'];
    const exponent = entry['e'];
    if (typeof kid !== 'string' || kid.trim() === '') continue;
    if (entry['kty'] !== 'RSA' || typeof modulus !== 'string' || typeof exponent !== 'string') continue;
    try {
      keys.set(kid, createPublicKey({ key: { kty: 'RSA', n: modulus, e: exponent }, format: 'jwk' }));
    } catch {
      // An unusable key must not break the whole JWKS: another key may verify the token.
    }
  }
  return keys;
}

/** The claims Google documents for an ID token, checked after the signature. */
function claimsToIdentity(
  payload: Record<string, unknown>,
  clientId: string,
  nowMs: number,
): Result<GoogleIdentity, 'invalid-token'> {
  const issuer = payload['iss'];
  if (typeof issuer !== 'string' || !GOOGLE_ID_TOKEN_ISSUERS.includes(issuer)) return err('invalid-token');

  const audience = payload['aud'];
  const audiences = typeof audience === 'string' ? [audience] : Array.isArray(audience) ? audience : [];
  if (!audiences.includes(clientId)) return err('invalid-token');

  // `exp` is seconds since the epoch; the boundary instant is already expired.
  const expiresAtSeconds = payload['exp'];
  if (
    typeof expiresAtSeconds !== 'number' ||
    !Number.isFinite(expiresAtSeconds) ||
    expiresAtSeconds * 1_000 <= nowMs
  ) {
    return err('invalid-token');
  }

  // Never trust an unverified email: it is the whole reason this flow exists (#117).
  if (payload['email_verified'] !== true) return err('invalid-token');

  const subject = payload['sub'];
  if (typeof subject !== 'string' || subject.trim() === '') return err('invalid-token');
  const email = payload['email'];
  if (typeof email !== 'string' || email.trim() === '') return err('invalid-token');

  const rawName = payload['name'];
  const name = typeof rawName === 'string' && rawName.trim() !== '' ? rawName.trim() : null;

  return ok({ subject: subject.trim(), email: email.trim(), name, emailVerified: true });
}
