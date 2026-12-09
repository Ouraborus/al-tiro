import { ERROR_CODES } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import {
  ERROR_KINDS,
  apiError,
  appError,
  cameraError,
  errorFromThrown,
  isAppError,
  unexpectedError,
  type AppError,
} from './app-error';
import type { ApiErrorCode } from '../../services/api/shopper-api';

const CLIENT_CODES: readonly ApiErrorCode[] = ['network-unavailable', 'invalid-response'];
const ALL_CODES: readonly ApiErrorCode[] = [...ERROR_CODES, ...CLIENT_CODES];

describe('AppError', () => {
  it('classifies every API code without a default branch', () => {
    for (const code of ALL_CODES) {
      const error = apiError(code, 500);
      expect(error.code).toBe(code);
      expect(ERROR_KINDS).toContain(error.kind);
      expect(typeof error.retryable).toBe('boolean');
      expect(error.source).toBe('api');
      expect(error.status).toBe(500);
    }
  });

  it('maps the codes the shopper can act on to the right kind', () => {
    expect(apiError('network-unavailable').kind).toBe('offline');
    expect(apiError('session-expired').kind).toBe('expired-visit');
    expect(apiError('session-not-found').kind).toBe('expired-visit');
    // A paid visit is not a dead one: it has a receipt and a way to start over (#292).
    expect(apiError('visit-completed').kind).toBe('visit-paid');
    expect(apiError('store-not-found').kind).toBe('not-found');
    expect(apiError('cart-locked').kind).toBe('conflict');
    expect(apiError('checkout-in-progress').kind).toBe('conflict');
    expect(apiError('payment-provider-unavailable').kind).toBe('unavailable');
    expect(apiError('store-not-connected').kind).toBe('unavailable');
    expect(apiError('unauthorized').kind).toBe('auth');
    expect(apiError('rate-limited').kind).toBe('rate-limited');
    expect(apiError('internal-error').kind).toBe('bug');
    expect(apiError('invalid-response').kind).toBe('bug');
    expect(apiError('invalid-credentials').kind).toBe('auth');
    expect(apiError('invalid-barcode').kind).toBe('invalid-input');
    // Invoicing codes: a down PAC is retried, a profile or certificate problem is input to fix.
    expect(apiError('invoicing-unavailable').kind).toBe('unavailable');
    expect(apiError('invoicing-unavailable').retryable).toBe(true);
    expect(apiError('invoicing-not-configured').kind).toBe('unavailable');
    expect(apiError('invoicing-time-zone-locked').kind).toBe('conflict');
    expect(apiError('invoicing-issuer-rejected').kind).toBe('invalid-input');
    expect(apiError('certificate-expired').kind).toBe('invalid-input');
    expect(apiError('payload-too-large').kind).toBe('invalid-input');
  });

  it('retries what can succeed on a second try and not what cannot', () => {
    expect(apiError('network-unavailable').retryable).toBe(true);
    expect(apiError('internal-error').retryable).toBe(true);
    expect(apiError('payment-provider-unavailable').retryable).toBe(true);
    expect(apiError('payment-rejected').retryable).toBe(true);
    expect(apiError('receipt-not-ready').retryable).toBe(true);
    expect(apiError('rate-limited').retryable).toBe(true);
    // A locked cart or a store without CoDi will answer the same again: retry is not the way out.
    expect(apiError('cart-locked').retryable).toBe(false);
    expect(apiError('store-not-connected').retryable).toBe(false);
    expect(apiError('session-expired').retryable).toBe(false);
    // Scanning again into a paid visit will always answer the same: the way out is the receipt.
    expect(apiError('visit-completed').retryable).toBe(false);
  });

  it('classifies camera refusals without blaming the shopper', () => {
    expect(cameraError('denied')).toMatchObject({
      kind: 'permission',
      code: 'camera-denied',
      retryable: false,
      source: 'camera',
    });
    expect(cameraError('unsupported').kind).toBe('unavailable');
    expect(cameraError('unsupported').retryable).toBe(false);
    expect(cameraError('unavailable').retryable).toBe(true);
  });

  it('turns an unexpected exception into a bug with developer detail only', () => {
    const error = unexpectedError(new TypeError('x is undefined'));
    expect(error).toMatchObject({ kind: 'bug', code: 'unexpected', source: 'exception' });
    expect(error.detail).toBe('TypeError: x is undefined');
    // The detail is for logs: a long message is cut, never copied into the diagnostics.
    expect(unexpectedError('x'.repeat(1_000)).detail).toHaveLength(240);
  });

  it('normalises anything thrown, and passes an AppError through', () => {
    const thrown = errorFromThrown('plain string');
    expect(thrown.kind).toBe('bug');
    expect(thrown.detail).toBe('plain string');
    expect(errorFromThrown(thrown)).toBe(thrown);
    expect(errorFromThrown(undefined).detail).toBeUndefined();
    const known: AppError = appError({ kind: 'not-found', code: 'store-not-found' });
    expect(errorFromThrown(known)).toBe(known);
  });

  it('recognises its own errors and rejects look-alikes', () => {
    expect(isAppError(apiError('not-found'))).toBe(true);
    expect(isAppError(new Error('boom'))).toBe(false);
    expect(isAppError(null)).toBe(false);
    expect(isAppError({ code: 'x', kind: 'bug' })).toBe(false);
  });

  it('defaults a generic app error to no retry and source app', () => {
    expect(appError({ kind: 'conflict', code: 'cart-changed' })).toEqual({
      kind: 'conflict',
      code: 'cart-changed',
      source: 'app',
      status: 0,
      retryable: false,
      requestId: null,
      retryAfterSeconds: null,
    });
  });

  it('carries the response handles support needs (#171)', () => {
    const error = apiError('rate-limited', 429, {
      requestId: 'req-123',
      retryAfterSeconds: 90,
    });
    expect(error).toMatchObject({
      kind: 'rate-limited',
      requestId: 'req-123',
      retryAfterSeconds: 90,
    });
    // A failure without a response has null handles, never undefined: the diagnostics rely on it.
    expect(apiError('network-unavailable').requestId).toBeNull();
    expect(apiError('network-unavailable').retryAfterSeconds).toBeNull();
    expect(unexpectedError('boom').requestId).toBeNull();
  });
});
