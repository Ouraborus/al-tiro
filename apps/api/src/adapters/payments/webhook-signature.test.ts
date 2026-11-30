import { describe, expect, it } from 'vitest';
import { header, signHmacSha256, verifyHmacSha256 } from './webhook-signature.js';

describe('webhook signatures', () => {
  const body = '{"hello":"world"}';
  const signature = signHmacSha256('secret', body);

  it('verifies a correct HMAC-SHA256 signature', () => {
    expect(verifyHmacSha256('secret', body, signature)).toBe(true);
  });

  it.each([
    ['wrong secret', 'other', body, signature],
    ['changed body', 'secret', `${body} `, signature],
    ['missing signature', 'secret', body, undefined],
    ['non-hex signature', 'secret', body, 'zz'],
    ['truncated signature', 'secret', body, signature.slice(0, 10)],
  ])('rejects %s', (_label, secret, b, sig) => {
    expect(verifyHmacSha256(secret, b, sig)).toBe(false);
  });

  it('reads headers case-insensitively', () => {
    expect(header({ 'X-Signature': 'abc' }, 'x-signature')).toBe('abc');
    expect(header({}, 'x-signature')).toBeUndefined();
  });
});
