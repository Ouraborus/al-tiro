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
export interface AuthThrottleLimits {
  readonly merchantSignInEmail: AuthAttemptLimit;
  readonly merchantSignInIp: AuthAttemptLimit;
  /** Anonymous Google ID-token sign-in (#117): no identity to key on, so per client IP only. */
  readonly googleSignInIp: AuthAttemptLimit;
  readonly merchantSignUpIp: AuthAttemptLimit;
  readonly staffSignInIp: AuthAttemptLimit;
  readonly staffSignInStore: AuthAttemptLimit;
  /** Shopper session start, per client IP: a short burst window (#182). */
  readonly shopperSessionBurst: AuthAttemptLimit;
  /** Shopper session start, per client IP: a sustained window on top of the burst one (#182). */
  readonly shopperSessionHourly: AuthAttemptLimit;
}

/**
 * The production policy, also the default when the deployment does not override it. The
 * `AUTH_THROTTLE_*_MAX` environment variables only change the `limit`, never the window, and the
 * E2E suite raises them because its workers share one client IP and create many accounts.
 */
export const AUTH_THROTTLE_LIMITS: AuthThrottleLimits = {
  /** Merchant sign-in, per email identity: 5 failures / 15 min. */
  merchantSignInEmail: { limit: 5, windowMs: 15 * 60_000 },
  /** Merchant sign-in, per client IP: 20 failures / 15 min. */
  merchantSignInIp: { limit: 20, windowMs: 15 * 60_000 },
  /** Google ID-token sign-in, per client IP: 20 failures / 15 min (#117). */
  googleSignInIp: { limit: 20, windowMs: 15 * 60_000 },
  /** Merchant sign-up, per client IP: 5 accepted requests / 60 min (every request counts). */
  merchantSignUpIp: { limit: 5, windowMs: 60 * 60_000 },
  /** Staff sign-in, per client IP: 20 failures / 15 min. */
  staffSignInIp: { limit: 20, windowMs: 15 * 60_000 },
  /** Staff sign-in, per store code identity: 10 failures / 15 min. */
  staffSignInStore: { limit: 10, windowMs: 15 * 60_000 },
  /**
   * Shopper session start, per client IP: 10 creations / minute (#182). Starting a session is
   * anonymous and writes rows, so a burst is the cheapest way to grow the database; real shoppers
   * start one session per visit and are nowhere near this.
   */
  shopperSessionBurst: { limit: 10, windowMs: 60_000 },
  /** Shopper session start, per client IP: 120 creations / hour, so a slow drip is bounded too. */
  shopperSessionHourly: { limit: 120, windowMs: 60 * 60_000 },
};

export type AuthThrottleKind =
  'merchant-sign-in' | 'merchant-google-sign-in' | 'merchant-sign-up' | 'staff-sign-in' | 'shopper-session';

/** A request without a usable client IP shares one bucket instead of escaping the limiter. */
const UNKNOWN_IP = 'unknown';

export interface AuthThrottleDependencies {
  readonly attempts: AuthAttemptStore;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Overrides the limit of each bucket; the window stays the policy's. Defaults to the policy. */
  readonly limits?: AuthThrottleLimits;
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

const merchantSignInEmailBucket = (email: string, limits: AuthThrottleLimits): Bucket => ({
  key: `merchant-sign-in:email:${digest(normalizeMerchantEmail(email))}`,
  limit: limits.merchantSignInEmail,
});

const merchantSignInIpBucket = (ip: string | null, limits: AuthThrottleLimits): Bucket => ({
  key: `merchant-sign-in:ip:${clientIp(ip)}`,
  limit: limits.merchantSignInIp,
});

const googleSignInIpBucket = (ip: string | null, limits: AuthThrottleLimits): Bucket => ({
  key: `merchant-google-sign-in:ip:${clientIp(ip)}`,
  limit: limits.googleSignInIp,
});

const merchantSignUpIpBucket = (ip: string | null, limits: AuthThrottleLimits): Bucket => ({
  key: `merchant-sign-up:ip:${clientIp(ip)}`,
  limit: limits.merchantSignUpIp,
});

const staffSignInStoreBucket = (storeCode: string, limits: AuthThrottleLimits): Bucket => ({
  key: `staff-sign-in:store:${digest(storeCode.trim().toLowerCase())}`,
  limit: limits.staffSignInStore,
});

const staffSignInIpBucket = (ip: string | null, limits: AuthThrottleLimits): Bucket => ({
  key: `staff-sign-in:ip:${clientIp(ip)}`,
  limit: limits.staffSignInIp,
});

const shopperSessionBurstBucket = (ip: string | null, limits: AuthThrottleLimits): Bucket => ({
  key: `shopper-session:ip:${clientIp(ip)}:burst`,
  limit: limits.shopperSessionBurst,
});

const shopperSessionHourlyBucket = (ip: string | null, limits: AuthThrottleLimits): Bucket => ({
  key: `shopper-session:ip:${clientIp(ip)}:hour`,
  limit: limits.shopperSessionHourly,
});

/**
 * Composes the anonymous authentication attempts into the buckets the limiter needs: an email or
 * store-code identity so one account cannot be guessed forever from many IPs, and a client IP so
 * one host cannot spread guesses across accounts. It owns the policy and the hashing; the routes
 * only ask and report.
 */
export class AuthThrottle {
  private readonly limits: AuthThrottleLimits;

  constructor(private readonly deps: AuthThrottleDependencies) {
    this.limits = deps.limits ?? AUTH_THROTTLE_LIMITS;
  }

  /** Whether a merchant sign-in may run: the email and the client IP must both be under their limits. */
  async checkMerchantSignIn(email: string, ip: string | null): Promise<AuthAttemptDecision> {
    return this.check('merchant-sign-in', [
      merchantSignInEmailBucket(email, this.limits),
      merchantSignInIpBucket(ip, this.limits),
    ]);
  }

  /** One rejected credential: counts against the email identity and the client IP. */
  async registerMerchantSignInFailure(email: string, ip: string | null): Promise<void> {
    await this.register([
      merchantSignInEmailBucket(email, this.limits),
      merchantSignInIpBucket(ip, this.limits),
    ]);
  }

  /** A successful sign-in proves the email's password: forget that identity's failures, keep the IP ones. */
  async clearMerchantSignIn(email: string): Promise<void> {
    await this.deps.attempts.clear(merchantSignInEmailBucket(email, this.limits).key);
  }

  /**
   * Whether a Google ID-token sign-in may run for this client IP. The endpoint is anonymous and
   * its only credential is a Google token, so there is no identity bucket to key on (#117).
   */
  async checkGoogleSignIn(ip: string | null): Promise<AuthAttemptDecision> {
    return this.check('merchant-google-sign-in', [googleSignInIpBucket(ip, this.limits)]);
  }

  /** One rejected Google credential counts against the client IP. */
  async registerGoogleSignInFailure(ip: string | null): Promise<void> {
    await this.register([googleSignInIpBucket(ip, this.limits)]);
  }

  /** Whether a merchant sign-up may run for this client IP. */
  async checkMerchantSignUp(ip: string | null): Promise<AuthAttemptDecision> {
    return this.check('merchant-sign-up', [merchantSignUpIpBucket(ip, this.limits)]);
  }

  /**
   * Counts one accepted sign-up request. Sign-up has no credential to reject, so every accepted
   * request counts before the use case runs (duplicate email included): the endpoint is a free
   * account-existence oracle and a scrypt CPU burn otherwise.
   */
  async countMerchantSignUpAttempt(ip: string | null): Promise<void> {
    await this.register([merchantSignUpIpBucket(ip, this.limits)]);
  }

  /** Whether a staff sign-in may run: the store code and the client IP must both be under their limits. */
  async checkStaffSignIn(storeCode: string, ip: string | null): Promise<AuthAttemptDecision> {
    return this.check('staff-sign-in', [
      staffSignInStoreBucket(storeCode, this.limits),
      staffSignInIpBucket(ip, this.limits),
    ]);
  }

  /** One rejected store code or PIN: counts against the store code identity and the client IP. */
  async registerStaffSignInFailure(storeCode: string, ip: string | null): Promise<void> {
    await this.register([
      staffSignInStoreBucket(storeCode, this.limits),
      staffSignInIpBucket(ip, this.limits),
    ]);
  }

  /** A successful sign-in proves the store's PIN: forget that store's failures, keep the IP ones. */
  async clearStaffSignIn(storeCode: string): Promise<void> {
    await this.deps.attempts.clear(staffSignInStoreBucket(storeCode, this.limits).key);
  }

  /**
   * Whether this client IP may start a shopper session. The endpoint is anonymous and writes a
   * session plus its cart, so both windows are checked and the stricter one wins (#182).
   */
  async checkShopperSession(ip: string | null): Promise<AuthAttemptDecision> {
    return this.check('shopper-session', [
      shopperSessionBurstBucket(ip, this.limits),
      shopperSessionHourlyBucket(ip, this.limits),
    ]);
  }

  /** One created shopper session counts against both windows. */
  async countShopperSession(ip: string | null): Promise<void> {
    await this.register([
      shopperSessionBurstBucket(ip, this.limits),
      shopperSessionHourlyBucket(ip, this.limits),
    ]);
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
