import * as z from 'zod/mini';
import { Id, Instant } from './primitives.js';

/** Who issues the CFDI for the sales Al Tiro takes (#122). */
export const InvoicingModeDto = z.enum(['al-tiro', 'external']);
export type InvoicingModeDto = z.infer<typeof InvoicingModeDto>;

export const InvoicingStateDto = z.enum([
  'not-configured',
  'external',
  'needs-certificate',
  'active',
  'certificate-not-yet-valid',
  'certificate-expired',
]);
export type InvoicingStateDto = z.infer<typeof InvoicingStateDto>;

/**
 * Mexico's time zones (#146), mirroring the domain's `MEXICAN_TIME_ZONES` (a test keeps them equal).
 * Global invoice periods and the CFDI's local time follow the store's zone.
 */
export const MexicanTimeZoneDto = z.enum([
  'America/Mexico_City',
  'America/Cancun',
  'America/Mazatlan',
  'America/Hermosillo',
  'America/Tijuana',
  'America/Ciudad_Juarez',
  'America/Ojinaga',
  'America/Matamoros',
]);
export type MexicanTimeZoneDto = z.infer<typeof MexicanTimeZoneDto>;

/** The merchant as CFDI issuer for one store. `postalCode` is the store's place of issue. */
export const InvoicingIssuerDto = z.object({
  rfc: z.string().check(z.minLength(12), z.maxLength(13)),
  name: z.string().check(z.minLength(1), z.maxLength(254)),
  regime: z.string().check(z.regex(/^\d{3}$/)),
  postalCode: z.string().check(z.regex(/^\d{5}$/)),
});
export type InvoicingIssuerDto = z.infer<typeof InvoicingIssuerDto>;

/** What the console needs to show invoicing for a store. Never any CSD key material. */
export const InvoicingSetupDto = z.object({
  storeId: Id,
  /** False when this deployment has no PAC configured (`INVOICING_PROVIDER=off`). */
  available: z.boolean(),
  state: InvoicingStateDto,
  mode: z.nullable(InvoicingModeDto),
  issuer: z.nullable(InvoicingIssuerDto),
  /** `America/Mexico_City` until the merchant picks another zone. */
  timeZone: MexicanTimeZoneDto,
  certificate: z.nullable(
    z.object({
      number: z.string(),
      validFrom: Instant,
      validUntil: Instant,
    }),
  ),
});
export type InvoicingSetupDto = z.infer<typeof InvoicingSetupDto>;

export const ConfigureInvoicingRequest = z.object({
  rfc: z.string().check(z.minLength(12), z.maxLength(20)),
  name: z.string().check(z.minLength(1), z.maxLength(254)),
  regime: z.string().check(z.maxLength(8)),
  postalCode: z.string().check(z.maxLength(10)),
  mode: InvoicingModeDto,
  /** Omitted keeps the current zone (Mexico City for a store that never chose one). */
  timeZone: z.optional(MexicanTimeZoneDto),
});
export type ConfigureInvoicingRequest = z.infer<typeof ConfigureInvoicingRequest>;

/**
 * A SAT CSD is a couple of kilobytes; 12 KB of base64 per file is generous and keeps the request
 * under the API's 32 KB body limit.
 */
const CsdFile = z.base64().check(z.minLength(4), z.maxLength(12_000));

/** The CSD files as base64 (DER `.cer`, encrypted DER `.key`) and the key password. */
export const RegisterInvoicingCertificateRequest = z.object({
  certificate: CsdFile,
  privateKey: CsdFile,
  password: z.string().check(z.minLength(1), z.maxLength(256)),
});
export type RegisterInvoicingCertificateRequest = z.infer<typeof RegisterInvoicingCertificateRequest>;
