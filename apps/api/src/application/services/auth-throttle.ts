import { createHash } from 'node:crypto';
import { normalizeMerchantEmail } from '@al-tiro/domain';
import type { AuthAttemptDecision, AuthAttemptLimit, AuthAttemptStore } from '../ports/auth-attempt-store.js';
import type { Clock } from '../ports/clock.js';
import type { Logger } from '../ports/logger.js';

/**
 * Authentication rate limits (#110). Policy lives in the application layer and is passed to the
 * store on every call, so adapters only persist counters. Every window is fixed: the first
 * failure opens it, later failures count inside it, and it does not extend.
 */
export const AUTH_THROTTLE_LIMITS = {
  /** Merchant sign-in, per email identity: 5 failures / 15 min. */
  merchantSignInEmail: { limit: 5, windowMs: 15 * 60_000 },
  /** Merchant sign-in, per client IP: 20 failures / 15 min. */
  merchantSignInIp: { limit: 20, windowMs: 15 * 60_000 },
  /** Merchant sign-up, per client IP: 5 accepted requests / 60 min (every request counts). */
  merchantSignUpIp: { limit: 5, windowMs: 60 * 60_000 },
  /** Staff sign-in, per client IP: 20 failures / 15 min. */
  staffSignInIp: { limit: 20, windowMs: 15 * 60_000 },
  /** Staff sign-in, per store code identity: 10 failures / 15 min. */
  staffSignInStore: { limit: 10, windowMs: 15 * 60_000 },
} as const satisfies Record<string, AuthAttemptLimit>;

export type AuthThrottleKind = 'merchant-sign-in' | 'merchant-sign-up' | 'staff-sign-in';

/** A request without a usable client IP shares one bucket instead of escaping the limiter. */
const UNKNOWN_IP = 'unknown';

export interface AuthThrottleDependencies {
  readonly attempts: AuthAttemptStore;
  readonly clock: Clock;
  readonly logger: Logger;
}

/** One key and the limit that applies to it. */
interface Bucket {
  readonly key: string;
  readonly limit: AuthAttemptLimit;
}

/** The only form of an identifier that may reach the attempt table: a SHA-256 hex digest. */
const digest = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * `0.0.0.0` is what a proxy says when it does not know the client; a missing value is the same
 * situation. Both share the `unknown` bucket. `trust proxy` is set to 1 when the app is built, so
 * `req.ip` already honours `X-Forwarded-For` behind Render.
 */
const clientIp = (ip: string | null): string => {
  const value = ip?.trim() ?? '';
  return value === '' || value === '0.0.0.0' ? UNKNOWN_IP : value;
};

const merchantSignInEmailBucket = (email: string): Bucket => ({
  key: `merchant-sign-in:email:${digest(normalizeMerchantEmail(email))}`,
  limit: AUTH_THROTTLE_LIMITS.merchantSignInEmail,
});

const merchantSignInIpBucket = (ip: string | null): Bucket => ({
  key: `merchant-sign-in:ip:${clientIp(ip)}`,
  limit: AUTH_THROTTLE_LIMITS.merchantSignInIp,
});

const merchantSignUpIpBucket = (ip: string | null): Bucket => ({
  key: `merchant-sign-up:ip:${clientIp(ip)}`,
  limit: AUTH_THROTTLE_LIMITS.merchantSignUpIp,
});

const staffSignInStoreBucket = (storeCode: string): Bucket => ({
  key: `staff-sign-in:store:${digest(storeCode.trim().toLowerCase())}`,
  limit: AUTH_THROTTLE_LIMITS.staffSignInStore,
});

const staffSignInIpBucket = (ip: string | null): Bucket => ({
  key: `staff-sign-in:ip:${clientIp(ip)}`,
  limit: AUTH_THROTTLE_LIMITS.staffSignInIp,
});

/**
 * Composes the anonymous authentication attempts into the buckets the limiter needs: an email or
 * store-code identity so one account cannot be guessed forever from many IPs, and a client IP so
 * one host cannot spread guesses across accounts. It owns the policy and the hashing; the routes
 * only ask and report.
 */
export class AuthThrottle {
  constructor(private readonly deps: AuthThrottleDependencies) {}

  /** Whether a merchant sign-in may run: the email and the client IP must both be under their limits. */
  async checkMerchantSignIn(email: string, ip: string | null): Promise<AuthAttemptDecision> {
    return this.check('merchant-sign-in', [merchantSignInEmailBucket(email), merchantSignInIpBucket(ip)]);
  }

  /** One rejected credential: counts against the email identity and the client IP. */
  async registerMerchantSignInFailure(email: string, ip: string | null): Promise<void> {
    await this.register([merchantSignInEmailBucket(email), merchantSignInIpBucket(ip)]);
  }

  /** A successful sign-in proves the email's password: forget that identity's failures, keep the IP ones. */
  async clearMerchantSignIn(email: string): Promise<void> {
    await this.deps.attempts.clear(merchantSignInEmailBucket(email).key);
  }

  /** Whether a merchant sign-up may run for this client IP. */
  async checkMerchantSignUp(ip: string | null): Promise<AuthAttemptDecision> {
    return this.check('merchant-sign-up', [merchantSignUpIpBucket(ip)]);
  }

  /**
   * Counts one accepted sign-up request. Sign-up has no credential to reject, so every accepted
   * request counts before the use case runs (duplicate email included): the endpoint is a free
   * account-existence oracle and a scrypt CPU burn otherwise.
   */
  async countMerchantSignUpAttempt(ip: string | null): Promise<void> {
    await this.register([merchantSignUpIpBucket(ip)]);
  }

  /** Whether a staff sign-in may run: the store code and the client IP must both be under their limits. */
  async checkStaffSignIn(storeCode: string, ip: string | null): Promise<AuthAttemptDecision> {
    return this.check('staff-sign-in', [staffSignInStoreBucket(storeCode), staffSignInIpBucket(ip)]);
  }

  /** One rejected store code or PIN: counts against the store code identity and the client IP. */
  async registerStaffSignInFailure(storeCode: string, ip: string | null): Promise<void> {
    await this.register([staffSignInStoreBucket(storeCode), staffSignInIpBucket(ip)]);
  }

  /** A successful sign-in proves the store's PIN: forget that store's failures, keep the IP ones. */
  async clearStaffSignIn(storeCode: string): Promise<void> {
    await this.deps.attempts.clear(staffSignInStoreBucket(storeCode).key);
  }

  private async check(kind: AuthThrottleKind, buckets: readonly Bucket[]): Promise<AuthAttemptDecision> {
    const now = this.deps.clock.now();
    const decisions = await Promise.all(
      buckets.map((bucket) => this.deps.attempts.check(bucket.key, bucket.limit, now)),
    );
    const blocked = decisions.filter(
      (decision): decision is { readonly allowed: false; readonly retryAfterSeconds: number } =>
        !decision.allowed,
    );
    if (blocked.length === 0) return { allowed: true };
    // Wait for the bucket that takes longest, so a client cannot retry into the shorter one.
    const retryAfterSeconds = Math.max(...blocked.map((decision) => decision.retryAfterSeconds));
    // Only the kind and the wait: never the email, store code or IP (AGENTS.md §10).
    this.deps.logger.warn('auth rate limited', { kind, retryAfterSeconds });
    return { allowed: false, retryAfterSeconds };
  }

  private async register(buckets: readonly Bucket[]): Promise<void> {
    const now = this.deps.clock.now();
    await Promise.all(
      buckets.map((bucket) => this.deps.attempts.registerFailure(bucket.key, bucket.limit, now)),
    );
  }
}
