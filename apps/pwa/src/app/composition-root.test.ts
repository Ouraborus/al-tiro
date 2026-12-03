import { describe, expect, it } from 'vitest';
import { HttpShopperApi } from '../services/api/http-shopper-api';
import { BrowserConnectivity } from '../services/connectivity';
import { FakeGoogleSignIn, GoogleIdentitySignIn } from '../services/google-sign-in';
import { createAppServices, readConfig } from './composition-root';

describe('composition root', () => {
  it('reads the API origin and the public Google client id from the build environment', () => {
    expect(readConfig({})).toEqual({ apiBaseUrl: '', googleClientId: null });
    expect(readConfig({ VITE_API_BASE_URL: 'https://api.altiro.mx/' })).toEqual({
      apiBaseUrl: 'https://api.altiro.mx',
      googleClientId: null,
    });
    expect(
      readConfig({
        VITE_GOOGLE_CLIENT_ID: ' 1234567890-abc.apps.googleusercontent.com ',
      }),
    ).toEqual({
      apiBaseUrl: '',
      googleClientId: '1234567890-abc.apps.googleusercontent.com',
    });
    // An empty or blank value means "not configured", never a broken Google button.
    expect(readConfig({ VITE_GOOGLE_CLIENT_ID: '' }).googleClientId).toBeNull();
    expect(readConfig({ VITE_GOOGLE_CLIENT_ID: '   ' }).googleClientId).toBeNull();
  });

  it('wires the browser adapters by default', () => {
    const services = createAppServices(window, { apiBaseUrl: '', googleClientId: null });
    expect(services.api).toBeInstanceOf(HttpShopperApi);
    expect(services.connectivity).toBeInstanceOf(BrowserConnectivity);
    expect(services.session.load()).toBeNull();
    expect(services.merchantSession.load()).toBeNull();
    expect(services.merchantStoreRecord.load()).toBeNull();
    expect(services.scans.pending()).toBe(0);
  });

  it('hides Google sign-in without a client id and wires the real provider with one', () => {
    const without = createAppServices(window, { apiBaseUrl: '', googleClientId: null });
    expect(without.googleSignIn).toBeInstanceOf(FakeGoogleSignIn);
    expect(without.googleSignIn.available).toBe(false);

    const withId = createAppServices(window, {
      apiBaseUrl: '',
      googleClientId: '1234567890-abc.apps.googleusercontent.com',
    });
    expect(withId.googleSignIn).toBeInstanceOf(GoogleIdentitySignIn);
    expect(withId.googleSignIn.available).toBe(true);
  });
});
