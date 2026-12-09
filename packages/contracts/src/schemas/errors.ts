import * as z from 'zod/mini';

/**
 * Stable error codes. The PWA maps each one to a message in `es-MX.ts`; the `message` field is
 * for developers and logs only, never shown to shoppers.
 */
export const ERROR_CODES = [
  'validation-failed',
  'not-found',
  'store-not-found',
  'session-not-found',
  'session-expired',
  /**
   * The visit was paid and is complete: scanning or editing its cart is over, but its receipt is
   * still there. Distinct from `session-expired` so the client keeps the session id (the receipt's
   * only credential) instead of wiping the visit (#292).
   */
  'visit-completed',
  'product-not-found',
  'invalid-barcode',
  'product-from-another-store',
  'cart-locked',
  'empty-cart',
  'line-not-found',
  'checkout-not-found',
  'checkout-in-progress',
  'store-not-connected',
  /**
   * The store is a deployment fixture (`demo`, `katia`): its pey account is rebuilt from the
   * deployment's environment on every boot, so the operator seller who may own it from #332 can
   * read it but never connect, disconnect, rotate or refresh it (HTTP 409).
   */
  'fixture-store-managed',
  'payment-provider-unavailable',
  'payment-rejected',
  'receipt-not-found',
  'receipt-not-ready',
  /**
   * The receipt exists but its exit window (30 min TTL) is over, so the rotating QR can no longer
   * be issued. HTTP 410: the pass is gone, and staff must not read it as a screenshot (#299).
   */
  'receipt-expired',
  'invalid-webhook',
  'invalid-credentials',
  'entry-code-taken',
  'email-taken',
  'invalid-entry-code',
  'unauthorized',
  /** Authenticated, but the request is not allowed: today, a cookie session without its CSRF header. */
  'forbidden',
  /** Too many failed attempts: the client must wait and retry (HTTP 429 + `Retry-After`). */
  'rate-limited',
  /** The external identity provider (Google) could not be reached or is not configured. */
  'identity-provider-unavailable',
  /**
   * The verified Google email belongs to a merchant that signs in with a password. Until email
   * verification exists (#111), that account has not proven ownership, so the Google identity is
   * not linked (#173): the merchant signs in with the password and can link Google afterwards.
   */
  'account-requires-password',
  /** No PAC is configured on this deployment, or it cannot be reached right now (#122). */
  'invoicing-unavailable',
  /** The store has no issuer profile, or another system invoices its sales. */
  'invoicing-not-configured',
  /**
   * The store already has global invoice records (any status, even empty periods), so its time
   * zone can no longer change: period boundaries would shift and leave sales uninvoiced or invoiced
   * twice (#146). Send `timeZone` with the first invoicing profile.
   */
  'invoicing-time-zone-locked',
  /**
   * The PAC refused the issuer profile while registering the CSD (for example, the name or régimen
   * does not match SAT's registry). The merchant fixes the profile, not the certificate.
   */
  'invoicing-issuer-rejected',
  /** The PAC refused the CSD: not a CSD, wrong password, or the key does not match it. */
  'certificate-invalid',
  /** The CSD belongs to another RFC than the store's issuer profile. */
  'certificate-rfc-mismatch',
  'certificate-expired',
  'certificate-revoked',
  /** The request body is larger than the route accepts (32 KB for JSON, 64 KB for webhooks). */
  'payload-too-large',
  'internal-error',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorDto = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    /**
     * The server's id for this request (`x-request-id`), when the deploy provides one. It is what
     * support searches the logs with; the PWA shows it in the error state and copies it in the
     * diagnosis (#171). Optional: older deploys and cached payloads have none.
     */
    requestId: z.optional(z.string()),
  }),
});
export type ErrorDto = z.infer<typeof ErrorDto>;
