/**
 * Whether a webhook signing secret can plausibly verify real provider signatures.
 *
 * pey always issues `whsec_`-prefixed secrets. A placeholder value (a `temporal` stand-in, a
 * `change-me`, an empty string) does not fail at boot: it fails silently later, when the provider's
 * signature is rejected and a paid sale never reaches the receipt. Reporting the *state* makes that
 * failure visible without ever exposing the secret itself.
 */
export type WebhookSecretStatus = 'ok' | 'placeholder' | 'malformed' | 'missing';

const PREFIX = 'whsec_';

const PLACEHOLDER_MARKERS = [
  'temporal',
  'placeholder',
  'change-me',
  'changeme',
  'replace-me',
  'example',
  'dev-only',
  'dummy',
  'sample',
  'xxx',
  'todo',
  'secret',
];

export function webhookSecretStatus(secret: string | null | undefined): WebhookSecretStatus {
  const value = secret?.trim() ?? '';
  if (value === '') return 'missing';
  const normalized = value.toLowerCase();
  if (!normalized.startsWith(PREFIX) || normalized.length <= PREFIX.length) return 'malformed';
  if (PLACEHOLDER_MARKERS.some((marker) => normalized.includes(marker))) return 'placeholder';
  return 'ok';
}
