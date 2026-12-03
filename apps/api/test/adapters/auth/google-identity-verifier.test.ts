import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  GOOGLE_JWKS_URL,
  GoogleJwksIdentityVerifier,
  type JwksFetch,
} from '../../../src/adapters/auth/google-identity-verifier.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';

const CLIENT_ID = 'al-tiro-test.apps.googleusercontent.com';
const KID = 'test-key-1';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const NOW_SECONDS = NOW.getTime() / 1_000;

/** The signing key the tests use; a second keypair proves a wrong signature is rejected. */
const keyPair = generateKeyPairSync('rsa', { modulusLength: 2_048 });
const otherKeyPair = generateKeyPairSync('rsa', { modulusLength: 2_048 });

const publicJwk = (kid: string, key: KeyObject = keyPair.publicKey) => {
  const jwk = key.export({ format: 'jwk' }) as { kty: string; n: string; e: string };
  return { ...jwk, kid, alg: 'RS256', use: 'sig' };
};

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

interface TokenOverrides {
  readonly kid?: string;
  readonly privateKey?: KeyObject;
  readonly header?: Record<string, unknown>;
  readonly claims?: Record<string, unknown>;
}

const aToken = (overrides: TokenOverrides = {}): string => {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: overrides.kid ?? KID,
    ...overrides.header,
  };
  const claims = {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    exp: NOW_SECONDS + 600,
    iat: NOW_SECONDS,
    sub: 'google-subject-1',
    email: 'katia@example.com',
    email_verified: true,
    name: 'Katia Pérez',
    ...overrides.claims,
  };
  const unsigned = `${b64(header)}.${b64(claims)}`;
  const signature = sign('RSA-SHA256', Buffer.from(unsigned), overrides.privateKey ?? keyPair.privateKey);
  return `${unsigned}.${signature.toString('base64url')}`;
};

interface StubFetch {
  readonly fetch: JwksFetch;
  readonly calls: string[];
}

/** A JWKS stub that answers every call with `keys` (a new body per call, like Google). */
const fetchServing = (...keySets: unknown[][]): StubFetch => {
  const calls: string[] = [];
  return {
    calls,
    fetch: async (url) => {
      calls.push(url);
      const keys = keySets[Math.min(calls.length - 1, keySets.length - 1)] ?? [];
      return { ok: true, status: 200, json: async () => ({ keys }) };
    },
  };
};

const fetchFailing = (): StubFetch => {
  const calls: string[] = [];
  return {
    calls,
    fetch: async (url) => {
      calls.push(url);
      throw new Error('network down');
    },
  };
};

describe('GoogleJwksIdentityVerifier', () => {
  let clock: FixedClock;
  let logger: MemoryLogger;

  const verifier = (fetch: JwksFetch, overrides: { cacheTtlMs?: number } = {}) =>
    new GoogleJwksIdentityVerifier({
      clientId: CLIENT_ID,
      clock,
      fetch,
      logger,
      ...(overrides.cacheTtlMs === undefined ? {} : { jwksCacheTtlMs: overrides.cacheTtlMs }),
    });

  beforeEach(() => {
    clock = new FixedClock(NOW);
    logger = new MemoryLogger();
  });

  it('verifies a valid ID token with the JWKS and returns the verified identity', async () => {
    const jwks = fetchServing([publicJwk(KID)]);
    const result = await verifier(jwks.fetch).verify(aToken());

    expect(result).toEqual({
      ok: true,
      value: {
        subject: 'google-subject-1',
        email: 'katia@example.com',
        name: 'Katia Pérez',
        emailVerified: true,
      },
    });
    expect(jwks.calls).toEqual([GOOGLE_JWKS_URL]);
    // Nothing about the token or the keys reaches the logs.
    expect(logger.entries).toEqual([]);
  });

  it('accepts both Google issuer spellings and an audience array', async () => {
    const jwks = fetchServing([publicJwk(KID)]);
    const local = verifier(jwks.fetch);
    for (const iss of ['accounts.google.com', 'https://accounts.google.com']) {
      const result = await local.verify(aToken({ claims: { iss, aud: ['other-client', CLIENT_ID] } }));
      expect(result.ok).toBe(true);
    }
  });

  it('returns name null when the token has no usable name', async () => {
    const jwks = fetchServing([publicJwk(KID)]);
    const result = await verifier(jwks.fetch).verify(aToken({ claims: { name: undefined } }));
    expect(result.ok && result.value.name).toBeNull();
  });

  it.each([
    ['a wrong audience', { aud: 'someone-else.apps.googleusercontent.com' }],
    ['a wrong issuer', { iss: 'https://evil.example.com' }],
    ['an expired token', { exp: NOW_SECONDS }],
    ['an unverified email', { email_verified: false }],
    ['an unverified email sent as a string', { email_verified: 'true' }],
    ['a missing subject', { sub: '' }],
    ['a missing email', { email: undefined }],
  ])('rejects %s with invalid-token', async (_case, claims) => {
    const jwks = fetchServing([publicJwk(KID)]);
    expect(await verifier(jwks.fetch).verify(aToken({ claims }))).toEqual({
      ok: false,
      error: 'invalid-token',
    });
  });

  it('rejects a token signed by another key (bad signature)', async () => {
    const jwks = fetchServing([publicJwk(KID)]);
    expect(await verifier(jwks.fetch).verify(aToken({ privateKey: otherKeyPair.privateKey }))).toEqual({
      ok: false,
      error: 'invalid-token',
    });
  });

  it('rejects a token with no signature or a signature of garbage bytes', async () => {
    const jwks = fetchServing([publicJwk(KID)]);
    const local = verifier(jwks.fetch);
    const token = aToken();
    const [header, payload] = token.split('.') as [string, string];
    expect(await local.verify(`${header}.${payload}.`)).toEqual({ ok: false, error: 'invalid-token' });
    // 256 valid base64url bytes that are not an RSA signature for this key.
    const garbage = Buffer.alloc(256, 7).toString('base64url');
    expect(await local.verify(`${header}.${payload}.${garbage}`)).toEqual({
      ok: false,
      error: 'invalid-token',
    });
  });

  it('rejects a malformed token or a non-RS256 algorithm without fetching keys', async () => {
    const jwks = fetchServing([publicJwk(KID)]);
    const local = verifier(jwks.fetch);
    for (const token of ['', 'not-a-jwt', 'a.b', '.b.c', 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.']) {
      expect(await local.verify(token), token).toEqual({ ok: false, error: 'invalid-token' });
    }
    expect(jwks.calls).toEqual([]);
  });

  it('refetches once for an unknown kid and rejects the token when it is still unknown', async () => {
    const jwks = fetchServing([publicJwk('another-kid')]);
    expect(await verifier(jwks.fetch).verify(aToken({ kid: 'rotated-kid' }))).toEqual({
      ok: false,
      error: 'invalid-token',
    });
    // First load, then the rotation refetch: exactly two, never a loop.
    expect(jwks.calls).toHaveLength(2);
  });

  it('accepts a token signed with a freshly rotated key (refetch on unknown kid)', async () => {
    const jwks = fetchServing([publicJwk('old-kid')], [publicJwk('new-kid')]);
    const local = verifier(jwks.fetch);
    // Warm the cache with the old key set.
    expect((await local.verify(aToken({ kid: 'old-kid' }))).ok).toBe(true);
    expect((await local.verify(aToken({ kid: 'new-kid' }))).ok).toBe(true);
    expect(jwks.calls).toHaveLength(2);
  });

  it('caches the JWKS until the TTL expires', async () => {
    const jwks = fetchServing([publicJwk(KID)]);
    const local = verifier(jwks.fetch, { cacheTtlMs: 60_000 });
    await local.verify(aToken());
    await local.verify(aToken());
    expect(jwks.calls).toHaveLength(1);

    clock.advance(60_000);
    await local.verify(aToken());
    expect(jwks.calls).toHaveLength(2);
  });

  it('maps network, HTTP and malformed-JWKS failures to provider-unavailable', async () => {
    const failing = fetchFailing();
    expect(await verifier(failing.fetch).verify(aToken())).toEqual({
      ok: false,
      error: 'provider-unavailable',
    });

    const httpError = verifier(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    expect(await httpError.verify(aToken())).toEqual({ ok: false, error: 'provider-unavailable' });

    const notJson = verifier(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('bad json');
      },
    }));
    expect(await notJson.verify(aToken())).toEqual({ ok: false, error: 'provider-unavailable' });

    const noKeys = verifier(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    expect(await noKeys.verify(aToken())).toEqual({ ok: false, error: 'provider-unavailable' });

    // Only the reason code is logged, never the token or the JWKS body.
    expect(logger.entries.map((entry) => entry.context)).toEqual([
      { reason: 'provider-unavailable' },
      { reason: 'provider-unavailable' },
      { reason: 'provider-unavailable' },
      { reason: 'provider-unavailable' },
    ]);
    expect(JSON.stringify(logger.entries)).not.toContain(aToken());
  });

  it('skips unusable keys in the JWKS and still verifies with the usable one', async () => {
    const jwks = fetchServing([{ kid: 'broken', kty: 'RSA', n: 'not-a-modulus', e: 'AQAB' }, publicJwk(KID)]);
    expect((await verifier(jwks.fetch).verify(aToken())).ok).toBe(true);
  });

  it('never logs the ID token or the JWKS modulus, even when rejecting it', async () => {
    const jwks = fetchServing([publicJwk(KID)]);
    const token = aToken({ claims: { aud: 'wrong-client' } });
    await verifier(jwks.fetch).verify(token);
    const logged = JSON.stringify(logger.entries);
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(publicJwk(KID).n);
    expect(logger.entries).toEqual([
      { level: 'warn', message: 'google identity verification failed', context: { reason: 'invalid-token' } },
    ]);
  });
});
