import { describe, expect, it } from 'vitest';
import { HttpShopperApi } from '../services/api/http-shopper-api';
import { BrowserConnectivity } from '../services/connectivity';
import { createAppServices, readConfig } from './composition-root';

describe('composition root', () => {
  it('reads the API origin from the build environment', () => {
    expect(readConfig({})).toEqual({ apiBaseUrl: '' });
    expect(readConfig({ VITE_API_BASE_URL: 'https://api.altiro.mx/' })).toEqual({
      apiBaseUrl: 'https://api.altiro.mx',
    });
  });

  it('wires the browser adapters by default', () => {
    const services = createAppServices(window, { apiBaseUrl: '' });
    expect(services.api).toBeInstanceOf(HttpShopperApi);
    expect(services.connectivity).toBeInstanceOf(BrowserConnectivity);
    expect(services.session.load()).toBeNull();
    expect(services.merchantSession.load()).toBeNull();
    expect(services.merchantStoreRecord.load()).toBeNull();
    expect(services.scans.pending()).toBe(0);
  });
});
