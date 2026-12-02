import { describe, expect, it } from 'vitest';
import { webhookSecretStatus } from '../../../src/application/services/webhook-secret.js';

/** A secret shaped like the ones pey issues: `whsec_` + base64 of 24 random bytes. */
const REAL = 'whsec_' + Buffer.from('0123456789abcdefghijklmn').toString('base64');

describe('webhookSecretStatus', () => {
  it('accepts a secret shaped like the ones the provider issues', () => {
    expect(webhookSecretStatus(REAL)).toBe('ok');
  });

  it('reports missing when nothing is configured', () => {
    expect(webhookSecretStatus(undefined)).toBe('missing');
    expect(webhookSecretStatus('')).toBe('missing');
    expect(webhookSecretStatus('   ')).toBe('missing');
  });

  it('reports malformed when it does not carry the provider prefix', () => {
    expect(webhookSecretStatus('dev-only-webhook-secret')).toBe('malformed');
    expect(webhookSecretStatus('whsec_')).toBe('malformed');
  });

  it('reports a placeholder, so a deploy cannot believe it is ready', () => {
    expect(webhookSecretStatus('whsec_temporal')).toBe('placeholder');
    expect(webhookSecretStatus('whsec_PLACEHOLDER')).toBe('placeholder');
    expect(webhookSecretStatus('whsec_change-me-please-0123456789')).toBe('placeholder');
  });
});
